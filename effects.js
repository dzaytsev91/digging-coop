'use strict';

function makeFieldEffects(context) {
  function fromRecording(encoded) {
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const data = new DataView(bytes.buffer);
    const buffer = context.createBuffer(1, bytes.length / 2, FieldSamples.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = data.getInt16(i * 2, true) / 32768;
    return buffer;
  }

  const shovels = FieldSamples.dig.map(fromRecording);
  const stone = fromRecording(FieldSamples.pick);
  const drawer = context.createBuffer(1,Math.round(context.sampleRate * 0.18),context.sampleRate);
  const drawerSamples = drawer.getChannelData(0);
  let drawerSeed = 91231;
  for (let i = 0; i < drawerSamples.length; i++) {
    const time = i / context.sampleRate;
    drawerSeed = (Math.imul(drawerSeed,1664525) + 1013904223) >>> 0;
    const noise = drawerSeed / 2147483648 - 1;
    const slide = time < 0.055 ? noise * 0.07 * Math.sin(Math.PI * time / 0.055) : 0;
    const hit = time - 0.055;
    const thud = hit < 0 ? 0 : (0.25 * Math.sin(hit * Math.PI * 2 * 155) +
      0.13 * Math.sin(hit * Math.PI * 2 * 287) + 0.16 * noise) * Math.exp(-hit * 95);
    const click = time - 0.084;
    const latch = click < 0 ? 0 : (0.17 * Math.sin(click * Math.PI * 2 * 1090) +
      0.09 * Math.sin(click * Math.PI * 2 * 1830)) * Math.exp(-click * 120);
    drawerSamples[i] = slide + thud + latch;
  }

  function play(buffer, gainValue, pitch = 1) {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = pitch * (0.95 + Math.random() * 0.1);
    gain.gain.value = gainValue;
    source.connect(gain).connect(context.destination);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    source.start();
  }

  const loop = context.createBuffer(1, Math.round(context.sampleRate * 1.6), context.sampleRate);
  const samples = loop.getChannelData(0);
  let seed = 1216437;
  let bass = 0;
  let air = 0;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2147483648 - 1;
    bass += (white - bass) * 0.025;
    air += (white - air) * 0.31;
    const t = i / context.sampleRate;
    const rumble = Math.sin(t * Math.PI * 2 * 53) * 0.09 + Math.sin(t * Math.PI * 2 * 86) * 0.037;
    samples[i] = (bass * 1.05 + air * 0.30 + rumble) * (0.82 + Math.sin(t * 41) * 0.12 + Math.sin(t * 65) * 0.06);
  }
  const fade = Math.round(context.sampleRate * 0.025);
  for (let i = 0; i < fade; i++) {
    // Match the slopes at the seam of the loop to prevent a periodic click.
    const blend = i / fade;
    samples[i] *= blend;
    samples[samples.length - 1 - i] *= blend;
  }

  let engine;
  let engineVolume;
  let power = 0;
  function thrust(level) {
    if (level === power) return;
    power = level;
    if (!engine && power) {
      engine = context.createBufferSource();
      engine.buffer = loop;
      engine.loop = true;
      engineVolume = context.createGain();
      engineVolume.gain.value = 0;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1700;
      engine.connect(filter).connect(engineVolume).connect(context.destination);
      engine.start();
    }
    if (!engine) return;
    const now = context.currentTime;
    engine.playbackRate.setTargetAtTime(0.82 + level * 0.12, now, 0.07);
    engineVolume.gain.setTargetAtTime(power ? 0.24 + 0.075 * level : 0, now, power ? 0.065 : 0.05);
  }

  function detectorPing(strength, capsule) {
    const tone = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    tone.type = capsule ? 'triangle' : 'sine';
    const frequency = (capsule ? 720 : 540) + strength * 2.2;
    tone.frequency.setValueAtTime(frequency, now);
    const peak = 0.085 * (0.65 + strength / 280);
    volume.gain.setValueAtTime(0.001, now);
    volume.gain.linearRampToValueAtTime(peak, now + 0.014);
    if (capsule) {
      volume.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      tone.frequency.setValueAtTime(frequency * 1.4, now + 0.072);
      volume.gain.setValueAtTime(0.001, now + 0.072);
      volume.gain.linearRampToValueAtTime(peak, now + 0.084);
      volume.gain.exponentialRampToValueAtTime(0.001, now + 0.142);
    } else {
      volume.gain.exponentialRampToValueAtTime(0.001, now + 0.104);
    }
    tone.connect(volume).connect(context.destination);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
    tone.start(now);
    tone.stop(now + (capsule ? 0.148 : 0.11));
  }

  return {
    dig: () => play(shovels[Math.floor(Math.random() * shovels.length)], 0.50),
    pick: hard => play(stone, hard ? 0.45 : 0.38, hard ? 1.12 : 0.9),
    cashDrawer: () => play(drawer,0.65),
    thrust, detectorPing,
  };
}
