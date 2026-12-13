import { Plugin, Store } from '@opencode/plugin/gui';
import { Schema } from 'effect';
import mic from './icons/mic.svg?raw';
import recording from './icons/recording.svg?raw';
import spinner from './icons/spinner.svg?raw';

/** The plugin's declarations, apart from the setup, so the files in src/gui can type `ctx` from them. */
export const declarations = Plugin.define({
  icons: { mic, recording, spinner },
  stores: {
    prefs: Store.global(
      Schema.Struct({
        micId: Schema.String,
        hideIdle: Schema.optional(Schema.Boolean),
        chime: Schema.optional(Schema.Boolean),
      }),
      { micId: '', hideIdle: false, chime: true },
    ),
  },
});
export type Ctx = Parameters<Plugin.Setup<typeof declarations>>[0];
