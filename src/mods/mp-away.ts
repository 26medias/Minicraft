/**
 * Away (spec C section 8): the player the host cannot count as playing. One pure function, so a test covers each trigger. The host sends no wave
 * to an away player and holds one in progress (the game does not run while the tab is hidden, the Esc menu is up, or the play-time timer froze it).
 */
export function computeAway(s: { tabHidden: boolean; escOpen: boolean; playTimeFrozen: boolean; connected: boolean }): boolean {
	return s.tabHidden || s.escOpen || s.playTimeFrozen || !s.connected;
}
