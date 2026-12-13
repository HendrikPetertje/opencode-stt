import startSound from './sounds/start.wav?inline';
import stopSound from './sounds/stop.wav?inline';

/**
 * Plays a short sound right away (inside the click or key press, where the browser allows audio) and returns a promise
 * that settles when it has finished. The start sound is awaited before the microphone opens, so it is not recorded.
 */
function playSound(url: string): Promise<void> {
  return new Promise((done) => {
    try {
      const audio = new Audio(url);
      audio.volume = 0.6;
      audio.onended = () => done();
      audio.onerror = () => done();
      void audio.play().catch((error) => {
        console.warn('opencode-stt: sound failed', error);
        done();
      });
      setTimeout(done, 1000);
    } catch (error) {
      console.warn('opencode-stt: sound failed', error);
      done();
    }
  });
}

export const playStart = () => playSound(startSound);
export const playStop = () => playSound(stopSound);
