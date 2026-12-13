import type { Actions } from './actions.ts';
import type { Recording } from './recording.ts';
import type { Session, State } from './state.ts';

/** What the components share: the state, the recording, the settings actions, and how to open the settings. */
export interface App {
  state: State;
  recording: Recording;
  actions: Actions;
  openSettings: (session: Session) => void;
}
