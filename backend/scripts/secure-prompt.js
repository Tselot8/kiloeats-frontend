import process from 'node:process';
import { emitKeypressEvents } from 'node:readline';

// Interactive terminal only. No environment/argv password fallback and no
// character echo (including masking characters that would reveal length).
export function secretPrompt(prompt, input = process.stdin, output = process.stdout) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') throw new Error('A private interactive terminal is required.');
  emitKeypressEvents(input);
  const wasRaw = input.isRaw;
  output.write(prompt);
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve, reject) => {
    let value = '', overflow = false;
    const finish = (error) => {
      input.off('keypress', keypress);
      input.off('end', ended);
      input.off('error', ended);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
      output.write('\n');
      if (error || overflow) reject(error || new Error('Private input exceeded the documented limit.')); else resolve(value);
      value = '';
    };
    const ended = () => finish(new Error('Private input was interrupted.'));
    const keypress = (text, key = {}) => {
      if (key.ctrl && key.name === 'c') return finish(new Error('Provisioning cancelled.'));
      if (['return', 'enter'].includes(key.name)) return finish();
      if (key.name === 'backspace') { value = [...value].slice(0, -1).join(''); return; }
      if (key.ctrl || key.meta || !text || [...text].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return;
      // Keep input bounded even when a large paste is attempted.
      if ([...value].length + [...text].length <= 128) value += text; else overflow = true;
    };
    input.on('keypress', keypress);
    input.once('end', ended);
    input.once('error', ended);
  });
}
