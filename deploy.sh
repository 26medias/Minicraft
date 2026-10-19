#!/usr/bin/env bash
#
# Deploys the Minicraft save API. It NEVER touches the website bucket
# gs://noah.leap-forward.ca — Julien deploys the front end himself.
#
#   ./deploy.sh            provision the bucket + deploy the function
#   ./deploy.sh --verify   assert the deployed state matches the design
#
set -euo pipefail

PROJECT="qs-trading"
REGION="us-central1"
BUCKET="minicraft-worlds"
# The play log (docs/play-log.md): one object per game. No versioning: every
# heartbeat rewrites the object, and old copies of a log line are worth nothing.
SESSIONS_BUCKET="minicraft-sessions"
GEO_DB="api/geo/dbip-country-lite.mmdb"
FUNCTION="minicraft-api"

function_uri() {
	gcloud functions describe "${FUNCTION}" --project="${PROJECT}" --region="${REGION}" \
		--format="value(serviceConfig.uri)" 2>/dev/null || true
}

runtime_sa() {
	echo "$(gcloud projects describe "${PROJECT}" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
}

verify() {
	local failures=0

	echo "==> Verifying gs://${BUCKET}"
	local describe_err
	if ! describe_err=$(gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" 2>&1 >/dev/null); then
		# Distinguish expired credentials from a genuinely missing bucket: reporting
		# "does not exist" for an auth failure invites someone to recreate a bucket
		# that is perfectly fine.
		if echo "${describe_err}" | grep -qiE 'reauth|credential|auth login|invalid_grant|does not have permission|forbidden'; then
			echo "CANNOT VERIFY: gcloud credentials are not usable."
			echo "  Run: gcloud auth login"
			echo "  (This says nothing about the bucket — check the API instead:"
			echo "   curl -s ${API_HINT:-https://minicraft-api-uv67ojrpvq-uc.a.run.app}/health )"
			return 2
		fi
		echo "FAIL: bucket does not exist"
		echo "${describe_err}" | head -3
		return 1
	fi

	local versioning
	versioning=$(gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" \
		--format="value(versioning_enabled)")
	if [[ "${versioning}" == "True" || "${versioning}" == "true" ]]; then
		echo "  ok: versioning enabled"
	else
		echo "  FAIL: versioning is '${versioning}'"
		failures=$((failures + 1))
	fi

	# One rule with BOTH conditions. Split into two rules they OR together, and a
	# deleted world's only backup would be purged at day 90.
	local rules
	rules=$(gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" \
		--format="json(lifecycle_config)")
	if echo "${rules}" | python3 -c '
import json,sys
d=json.load(sys.stdin)
r=(d.get("lifecycle_config") or {}).get("rule") or []
assert len(r)==1, f"expected exactly 1 lifecycle rule, got {len(r)}"
c=r[0]["condition"]
assert c.get("daysSinceNoncurrentTime")==90, c
assert c.get("numNewerVersions")==10, c
' 2>/dev/null; then
		echo "  ok: one lifecycle rule with both conditions"
	else
		echo "  FAIL: lifecycle is not a single ANDed rule"
		echo "${rules}"
		failures=$((failures + 1))
	fi

	local soft
	soft=$(gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" \
		--format="value(soft_delete_policy.retentionDurationSeconds)")
	if [[ "${soft}" == "7776000" ]]; then
		echo "  ok: 90-day soft delete"
	else
		echo "  FAIL: soft-delete retention is '${soft}', expected 7776000"
		failures=$((failures + 1))
	fi

	local sa
	sa=$(runtime_sa)
	if gcloud storage buckets get-iam-policy "gs://${BUCKET}" --project="${PROJECT}" \
		--format=json | grep -q "${sa}"; then
		echo "  ok: runtime service account bound"
	else
		echo "  FAIL: ${sa} has no binding on the bucket"
		failures=$((failures + 1))
	fi

	local uri
	uri=$(function_uri)
	if [[ -z "${uri}" ]]; then
		echo "  FAIL: function ${FUNCTION} is not deployed"
		failures=$((failures + 1))
	else
		local body
		body=$(curl -s "${uri}/health" || true)
		if echo "${body}" | grep -q '"codec":3'; then
			echo "  ok: ${uri}/health -> codec 3"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected {\"ok\":true,\"codec\":3}; old codec still deployed?)"
			failures=$((failures + 1))
		fi
		# Crafting save fields + old-client guard (crafting spec §10).
		if echo "${body}" | grep -q '"playerExtras":1'; then
			echo "  ok: ${uri}/health -> playerExtras 1"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected \"playerExtras\":1; pre-crafting API still deployed?)"
			failures=$((failures + 1))
		fi
		# Mod system save fields: mods, player.research, player.treasure (mod system spec §6). The site gates "switch a pack on" on it.
		if echo "${body}" | grep -q '"modsField":1'; then
			echo "  ok: ${uri}/health -> modsField 1"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected \"modsField\":1; pre-mods API still deployed?)"
			failures=$((failures + 1))
		fi
		# Earn save fields: player.stats, player.stickers, player.quests, player.earn (earn-every-block spec §5). The site ships only after this reads 1.
		if echo "${body}" | grep -q '"earnField":1'; then
			echo "  ok: ${uri}/health -> earnField 1"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected \"earnField\":1; pre-earn API still deployed?)"
			failures=$((failures + 1))
		fi
	fi

	echo "==> Verifying the play log"
	if gcloud storage buckets describe "gs://${SESSIONS_BUCKET}" --project="${PROJECT}" >/dev/null 2>&1; then
		echo "  ok: gs://${SESSIONS_BUCKET} exists"
	else
		echo "  FAIL: gs://${SESSIONS_BUCKET} does not exist"
		failures=$((failures + 1))
	fi
	if [[ -n "${uri}" ]]; then
		if echo "${body}" | grep -q '"playLog":1' && echo "${body}" | grep -q '"geo":1'; then
			echo "  ok: ${uri}/health -> playLog 1, geo 1"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected \"playLog\":1 and \"geo\":1)"
			failures=$((failures + 1))
		fi
	fi

	if [[ ${failures} -gt 0 ]]; then
		echo "==> ${failures} check(s) failed"
		return 1
	fi
	echo "==> All checks passed"
}

if [[ "${1:-}" == "--verify" ]]; then
	verify
	exit $?
fi

echo "==> Ensuring bucket gs://${BUCKET}"
if ! gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" >/dev/null 2>&1; then
	gcloud storage buckets create "gs://${BUCKET}" \
		--project="${PROJECT}" --location="${REGION}" --uniform-bucket-level-access
else
	echo "    already exists"
fi

echo "==> Enabling versioning and a 90-day soft-delete net"
gcloud storage buckets update "gs://${BUCKET}" --project="${PROJECT}" \
	--versioning --soft-delete-duration=90d

echo "==> Applying lifecycle (ONE rule: conditions AND together)"
LIFECYCLE=$(mktemp)
cat > "${LIFECYCLE}" <<'JSON'
{"lifecycle":{"rule":[{"action":{"type":"Delete"},
  "condition":{"daysSinceNoncurrentTime":90,"numNewerVersions":10}}]}}
JSON
gcloud storage buckets update "gs://${BUCKET}" --project="${PROJECT}" --lifecycle-file="${LIFECYCLE}"
rm -f "${LIFECYCLE}"

echo "==> Granting the runtime service account object access"
SA=$(runtime_sa)
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
	--project="${PROJECT}" --member="serviceAccount:${SA}" \
	--role=roles/storage.objectAdmin >/dev/null

echo "==> Ensuring the play-log bucket gs://${SESSIONS_BUCKET}"
if ! gcloud storage buckets describe "gs://${SESSIONS_BUCKET}" --project="${PROJECT}" >/dev/null 2>&1; then
	gcloud storage buckets create "gs://${SESSIONS_BUCKET}" \
		--project="${PROJECT}" --location="${REGION}" --uniform-bucket-level-access \
		--public-access-prevention
else
	echo "    already exists"
fi
gcloud storage buckets add-iam-policy-binding "gs://${SESSIONS_BUCKET}" \
	--project="${PROJECT}" --member="serviceAccount:${SA}" \
	--role=roles/storage.objectAdmin >/dev/null

echo "==> Fetching the DB-IP Lite country database (CC BY 4.0, https://db-ip.com)"
# Published monthly; early in a month this month's file may not be out yet.
mkdir -p "$(dirname "${GEO_DB}")"
GEO_TMP=$(mktemp)
if curl -sSfL "https://download.db-ip.com/free/dbip-country-lite-$(date -u +%Y-%m).mmdb.gz" -o "${GEO_TMP}" \
	|| curl -sSfL "https://download.db-ip.com/free/dbip-country-lite-$(date -u -d '-1 month' +%Y-%m).mmdb.gz" -o "${GEO_TMP}"; then
	# Unzipped beside the old copy and moved into place, so a failure never leaves half a file.
	gunzip -c "${GEO_TMP}" > "${GEO_DB}.new" && mv "${GEO_DB}.new" "${GEO_DB}"
	echo "    $(du -h "${GEO_DB}" | cut -f1) ${GEO_DB}"
elif [[ -f "${GEO_DB}" ]]; then
	echo "    download failed; deploying the copy already in ${GEO_DB}"
else
	echo "    download failed and no copy: the play log will record IPs without countries"
fi
rm -f "${GEO_TMP}"

echo "==> Deploying ${FUNCTION}"
gcloud functions deploy "${FUNCTION}" \
	--project="${PROJECT}" --region="${REGION}" --gen2 \
	--runtime=nodejs22 --source=api --entry-point=minicraftApi \
	--trigger-http --allow-unauthenticated \
	--memory=512Mi --timeout=60s --max-instances=3 \
	--set-env-vars="WORLDS_BUCKET=${BUCKET},SESSIONS_BUCKET=${SESSIONS_BUCKET}"

URL=$(function_uri)
echo "==> Deployed: ${URL}"
echo
verify
echo
echo "Set this in .env.local for local dev:"
echo "  VITE_MINICRAFT_API_URL=${URL}"
