/** The speech engines the sidecar can run: each one needs its own Python environment. */
export type Engine = 'mlx' | 'sherpa';

export interface Runtime {
  label: string;
  /** Heading of the engine's group in the model picker: what it runs on and where. */
  group: string;
  /** What `pip install` gets. */
  packages: readonly string[];
  /** Module imported to check the environment works. */
  module: string;
  /** What the install prompt says about it. */
  blurb: string;
}

export const RUNTIMES: Readonly<Record<Engine, Runtime>> = {
  mlx: {
    label: 'MLX (Apple Silicon GPU)',
    group: 'MLX · runs on the Apple GPU, Apple Silicon only',
    packages: ['mlx-audio>=0.6.10', 'numpy'],
    module: 'mlx_audio',
    blurb: 'mlx-audio runs Nemotron on the Apple GPU.',
  },
  sherpa: {
    label: 'sherpa-onnx (CPU)',
    group: 'sherpa-onnx · runs on the CPU, macOS and Linux',
    packages: ['sherpa-onnx', 'numpy'],
    module: 'sherpa_onnx',
    blurb: 'sherpa-onnx runs Nemotron on the CPU, on macOS and Linux.',
  },
};

export interface SttModel {
  id: string;
  label: string;
  engine: Engine;
  /** Approximate download size, for the picker. */
  size: string;
  /** Knows many languages: the language setting applies. English-only models ignore it. */
  multilingual: boolean;
  /** mlx: the Hugging Face repository. */
  repo?: string;
  /** sherpa: the archive to download (a .tar.bz2 with one folder inside, named like the archive). */
  url?: string;
}

const SHERPA = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const sherpaEnglish = (chunkMs: number): SttModel => ({
  id: `sherpa-en-${chunkMs}`,
  label: `Nemotron 3.0 English ${chunkMs} ms`,
  engine: 'sherpa',
  size: '464 MB',
  multilingual: false,
  url: `${SHERPA}/sherpa-onnx-nemotron-speech-streaming-en-0.6b-${chunkMs}ms-int8-2026-04-25.tar.bz2`,
});

export const MODELS: readonly SttModel[] = [
  {
    id: 'mlx-en-4bit',
    label: 'Nemotron 3.0 English',
    engine: 'mlx',
    size: '618 MB',
    multilingual: false,
    repo: 'animaslabs/nemotron-speech-streaming-en-0.6b-mlx-4bit',
  },
  {
    id: 'mlx-en-8bit',
    label: 'Nemotron 3.0 English 8-bit',
    engine: 'mlx',
    size: '886 MB',
    multilingual: false,
    repo: 'animaslabs/nemotron-speech-streaming-en-0.6b-mlx-8bit',
  },
  {
    id: 'mlx-en',
    label: 'Nemotron 3.0 English full precision',
    engine: 'mlx',
    size: '2.5 GB',
    multilingual: false,
    repo: 'nvidia/nemotron-speech-streaming-en-0.6b',
  },
  {
    id: 'mlx-35-8bit',
    label: 'Nemotron 3.5 multilingual',
    engine: 'mlx',
    size: '756 MB',
    multilingual: true,
    repo: 'mlx-community/nemotron-3.5-asr-streaming-0.6b-8bit',
  },
  {
    id: 'mlx-35',
    label: 'Nemotron 3.5 multilingual bf16',
    engine: 'mlx',
    size: '1.3 GB',
    multilingual: true,
    repo: 'mlx-community/nemotron-3.5-asr-streaming-0.6b',
  },
  sherpaEnglish(160),
  sherpaEnglish(560),
  sherpaEnglish(1120),
];

/** Name and size, as the picker lists it: `Nemotron 3.0 English · 618 MB`. */
export const modelTitle = (model: SttModel): string => `${model.label} · ${model.size}`;

export const modelById = (id: string): SttModel | undefined => MODELS.find((model) => model.id === id);

/** The MLX engine needs Apple Silicon. */
export const engineSupported = (engine: Engine, platform: string, arch: string): boolean =>
  engine !== 'mlx' || (platform === 'darwin' && arch === 'arm64');

/** MLX English 4-bit on Apple Silicon, sherpa-onnx everywhere else. */
export const defaultModelId = (platform: string, arch: string): string =>
  engineSupported('mlx', platform, arch) ? 'mlx-en-4bit' : 'sherpa-en-560';

/** Folder name a sherpa archive unpacks to. */
export function archiveFolder(url: string): string {
  return (url.split('/').pop() ?? '').replace(/\.tar\.bz2$/, '');
}

/** Look-aheads the MLX English model was trained for; the multilingual one also has 320. */
export const CHUNK_CHOICES: readonly number[] = [160, 560, 1120];

/** Hugging Face cache folder name for a repository: `a/b` -> `models--a--b`. */
export const repoCacheName = (repo: string): string => `models--${repo.replace(/\//g, '--')}`;
