export interface SettledControlPanelWindowState {
  isControlPanel: boolean;
  isLoading: boolean;
  isWaitingForPolicyStart: boolean;
  showOnboarding: boolean;
}

export function resolveSettledControlPanelWindowMode(
  state: SettledControlPanelWindowState
): "restore" | null {
  if (
    !state.isControlPanel ||
    state.isLoading ||
    state.isWaitingForPolicyStart ||
    state.showOnboarding
  ) {
    return null;
  }

  return "restore";
}
