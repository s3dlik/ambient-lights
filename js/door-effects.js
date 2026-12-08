// Protocol for the opt-in File122 072 firmware. No writes occur in this module.
/**
 * Custom build number of a software reply such as '261115-080' -> 80 (null for vendor or other builds).
 * Version checks are ranges so a newer custom build keeps working without an app update
 * (080 was flashed while the published app still listed builds only up to 079).
 */
const customBuild = software => {
  const match = /^261115-(\d{3})$/.exec(software ?? '');
  return match ? Number(match[1]) : null;
};
/** Door-effects protocol: 072 (compact) and 074 onwards (stream mode). 071 and 073 do not speak it. */
export const isDoorFirmware = software => { const n = customBuild(software); return n === 72 || n >= 74; };
/** Goodbye when the engine stops (op 5): 076 to 084, removed in 085/086, back (alone) from 087. */
export const hasGoodbye = software => { const n = customBuild(software); return (n >= 76 && n < 85) || n >= 87; };
/** 085 and 086: no goodbye; after the engine stops the car controls the strips until it runs again. */
export const stepsAsideAfterDrive = software => { const n = customBuild(software); return n >= 85 && n < 87; };
/**
 * 087 onwards: goodbye only. The box never touches door packets (the car's own door warning stays);
 * it understands op 3 (only the reverse mask, byte b) and op 5. op 0, 1 and 4 are accepted and ignored.
 */
export const goodbyeOnly = software => customBuild(software) >= 87;
/** 088 onwards: the dash retracts like the reversed Center welcome; its direction is bits 4..5 of op 3 b. */
export const hasDashRetract = software => customBuild(software) >= 88;
/** Dash directions (088+; 089 covers both wired outputs as one line): 0 reverse of the welcome (outer ends first), 1 from the welcome's start outward, 2 both ends of the whole dash to its middle. */
export const DASH_STYLES = ['Reverse of welcome', 'Other way', 'Ends to middle'];
/** 090 onwards: op 6 a=1 runs the goodbye now (lights on, engine off, doors closed), a=0 ends it. Nothing is saved. */
export const hasGoodbyeTest = software => customBuild(software) >= 90;
export const goodbyeTestCommand = start => doorCommand(6, [start ? 1 : 0]);
/** Everything a goodbye-only box needs: the strip directions, then goodbye on/off and speed. */
export function goodbyeOnlyCommands({ goodbye, goodbyeTime, reverse, dashStyle = 0 }) {
  byte(reverse, 15); byte(dashStyle, 2);
  return [doorCommand(3, [0, reverse | (dashStyle << 4), 15, 5]), goodbyeCommand(goodbye === true, goodbyeTime)];
}
/** 077 onwards: settings saved in the box (and only Solid/Blink/Pulse fit). */
export const savesInBox = software => customBuild(software) >= 77;
/** 077 only: car-signal snapshot (op 6) and a settable goodbye trigger. 078 has the RPM rule built in. */
export const needsGoodbyeSignal = software => customBuild(software) === 77;
/**
 * op 5: goodbye on/off, time per stage (rear strips, then front) in 100 ms steps, and the engine-off
 * signal [byte offset 0..63 in the box's car state, bit mask, invert]. Mask 0 = ignition rule
 * (076 ignores the signal bytes).
 */
export function goodbyeCommand(on, time, signal = [0, 0, 0]) {
  if (!Number.isInteger(time) || time < 3 || time > 50) throw new Error('Invalid goodbye time');
  if (!Array.isArray(signal) || signal.length !== 3) throw new Error('Invalid goodbye signal');
  const [offset, mask, invert] = signal;
  return doorCommand(5, [on ? 1 : 0, time, byte(offset, 63), byte(mask), byte(invert, 1)]);
}
/** op 6: snapshot of 16 bytes of the box's car state (chunk 0..3 covers 64 bytes). */
export const snapshotCommand = chunk => doorCommand(6, [byte(chunk, 3)]);
export const DOOR_EFFECTS = ['Solid', 'Blink', 'Pulse', 'Repeating wipe', 'Comet'];
const byte = (n, max = 255) => {
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error('Door-effect value out of range');
  return n;
};
export function doorCommand(op, values = []) {
  if (values.length > 5) throw new Error('Door command is too long');
  const bytes = [0x7e, 0xd7, 0x72, byte(op, 6), ...values.map(n => byte(n))];
  while (bytes.length < 9) bytes.push(0);
  bytes.push(bytes.reduce((sum, n) => sum ^ n, 0xa5));
  return bytes.map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function doorConfiguration({ effect, color, brightness, period, mapping, reverse, enabled }) {
  byte(effect, 4); byte(brightness, 100); byte(reverse, 15); byte(enabled, 15);
  if (!enabled || !/^#[0-9a-f]{6}$/i.test(color) || !Number.isInteger(period) || period < 5 || period > 100) throw new Error('Invalid door-effect settings');
  if (!Array.isArray(mapping) || mapping.length !== 4 || new Set(mapping).size !== 4) throw new Error('Assign each door bit once');
  const packed = mapping.reduce((n, bit, i) => n | (byte(bit, 3) << (2 * i)), 0);
  const rgb = color.slice(1).match(/../g).map(n => parseInt(n, 16));
  return [doorCommand(1, [effect, ...rgb, brightness]), doorCommand(3, [packed, reverse, enabled, period]), doorCommand(4, [1])];
}
export function parseDoorReply(raw) {
  const text = String(raw).replace(/^<|>$/g, '');
  // S/X come from the compact 072 build; C/M/W/E/N only from the first 072 build.
  const match = /^072 ([SCMWENXD]) ([0-9A-F]+)$/.exec(text);
  if (!match) return null;
  const lengths = { S: 5, C: 5, M: 4, W: 6, E: 3, N: 4, X: 1, D: 17 };
  // 084 adds three diagnostic bytes to S: stock light state, goodbye state, frames sent (mod 256)
  const ok = match[2].length === lengths[match[1]] * 2 || (match[1] === 'S' && match[2].length === 16);
  if (!ok) return null;
  return { kind: match[1], values: match[2].match(/../g).map(n => parseInt(n, 16)) };
}
export const DOOR_REASONS = ['Idle', 'Door effect active', 'Native lights disabled', 'Ignition is off', 'Lights are off or fading', 'A/C overlay has priority', 'Disabled', 'Preview ended'];
/** Refusal codes in <072 X code> replies (compact 072 build). */
export const DOOR_REFUSALS = { 1: 'wrong command length', 2: 'bad header or checksum', 3: 'unknown command' };
