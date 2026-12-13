import { installReply, type ModelInfo } from '../shared/dictation.ts';
import type { Settings } from '../shared/settings.ts';
import { errorText, type Session, type State } from './state.ts';

/** What the settings dialog does: save a setting, install a speech model, list the models a reviewer can be. */
export function createActions(state: State) {
  const { ctx, rpc, refresh, toast } = state;

  const reviewerModels = async (session: Session) => {
    try {
      const res = await ctx.client.model.list({
        location: session?.directory ? { directory: session.directory } : undefined,
      });
      return res.data;
    } catch {
      return [];
    }
  };

  const set = (session: Session, name: keyof Settings, value: unknown) =>
    void rpc()
      .setSetting({ key: name, value })
      .then(() => refresh(session))
      .catch((error: unknown) => toast("Couldn't save", 'error', errorText(error)));

  const install = async (session: Session, model: ModelInfo) => {
    const steps = [
      model.runtimeInstalled
        ? ''
        : `${model.blurb} It is installed in its own Python environment (needs uv or Python 3.11+).`,
      model.installed ? '' : `Then the model (${model.size}) is downloaded into ${model.folder}.`,
    ]
      .filter(Boolean)
      .join(' ');
    const ok = await ctx.dialogs.confirm({
      title: `Install ${model.label}?`,
      description: steps,
      confirm: 'Install',
      cancel: 'Cancel',
    });
    if (!ok) return;
    const loading = ctx.toast.show({ variant: 'loading', title: `Installing ${model.label}…`, persistent: true });
    try {
      const reply = installReply(await rpc().install({ id: model.id }));
      loading.dismiss();
      reply.ok
        ? toast(`${model.label} is ready and selected`, 'success')
        : toast('Install failed', 'error', reply.error ?? '');
    } catch (error) {
      loading.dismiss();
      toast('Install failed', 'error', errorText(error));
    }
    void refresh(session);
  };

  return { reviewerModels, set, install };
}

export type Actions = ReturnType<typeof createActions>;
