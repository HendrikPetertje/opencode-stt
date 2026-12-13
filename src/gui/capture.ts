const CHUNK_SAMPLES = 1600;
const SAMPLE_RATE = 16000;

export const toBase64 = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

export type Capture = Awaited<ReturnType<typeof openMicrophone>>;

/** One live capture: microphone -> 16 kHz mono 16-bit blocks of 100 ms, handed to `onBlock` in order. */
export async function openMicrophone(
  deviceId: string,
  onBlock: (pcm: Uint8Array) => void,
  onLevel: (level: number) => void,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
    },
  });
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  const source = context.createMediaStreamSource(stream);
  const node = context.createScriptProcessor(4096, 1, 1);
  const ratio = context.sampleRate / SAMPLE_RATE;
  let pending: number[] = [];
  let position = 0;
  node.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    let sum = 0;
    for (; position < input.length; position += ratio) {
      const sample = Math.max(-1, Math.min(1, input[Math.floor(position)] ?? 0));
      pending.push(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
      sum += sample * sample;
    }
    position -= input.length;
    onLevel(Math.min(1, Math.sqrt(sum / Math.max(1, input.length / ratio)) * 4));
    while (pending.length >= CHUNK_SAMPLES) {
      const block = new Int16Array(pending.slice(0, CHUNK_SAMPLES));
      pending = pending.slice(CHUNK_SAMPLES);
      onBlock(new Uint8Array(block.buffer));
    }
  };
  source.connect(node);
  node.connect(context.destination);
  return {
    /** Stops capturing and returns what is left as a last block. */
    async stop() {
      node.disconnect();
      source.disconnect();
      for (const track of stream.getTracks()) track.stop();
      await context.close().catch(() => {});
      if (pending.length > 0) onBlock(new Uint8Array(new Int16Array(pending).buffer));
      pending = [];
    },
  };
}
