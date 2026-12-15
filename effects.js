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
  const coins = fromRecording(FieldSamples.coins);
  // Render the two rising notes once, with a soft attack and a short bell overtone.
  const rate = FieldSamples.sampleRate;
  const saleChime = context.createBuffer(1, Math.round(rate * 0.62), rate);
  const chime = saleChime.getChannelData(0);
  for (const [start, frequency, level] of [[0, 523.25, 0.46], [0.115, 783.99, 0.52]]) {
    const offset = Math.round(start * rate);
    for (let i = offset; i < chime.length; i++) {
      const t = (i - offset) / rate;
      const phase = 2 * Math.PI * frequency * t;
      const envelope = (1 - Math.exp(-t * 320)) * Math.exp(-t * 8.5);
      const overtone = 0.23 * Math.sin(phase * 2.01) + 0.09 * Math.sin(phase * 3.97);
      const fade = Math.min(1, (chime.length - 1 - i) / (rate * 0.04));
      chime[i] += level * envelope * fade * (Math.sin(phase) + Math.exp(-t * 16) * overtone);
    }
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
    return source;
  }

  let coinSound = null;
  function purchase() {
    if (coinSound) return;
    coinSound = play(coins,0.46);
    coinSound.addEventListener('ended', () => { coinSound = null; }, {once:true});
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

  // A low landing thump with several short dry cracks, or a blade ringing on stone.
  function impactBuffer(metal) {
    const buffer = context.createBuffer(1,Math.round(rate*(metal ? .42 : .34)),rate);
    const wave = buffer.getChannelData(0);
    const strikes = metal ? [[0,1],[.019,.28]] : [[0,.85],[.026,1],[.057,.72],[.069,.38],[.112,.29]];
    for (const [start,level] of strikes) {
      let low = 0, mid = 0;
      const offset = Math.round(start*rate);
      for (let i=offset;i<wave.length;i++) {
        const t = (i-offset)/rate;
        const noise = Math.random()*2-1;
        low += (noise-low)*.085;
        mid += (noise-mid)*.54;
        const crack = (mid-low)*Math.exp(-t*(metal ? 110 : 85));
        const body = (low*1.6 + Math.sin(2*Math.PI*(metal ? 182 : 84)*t)*.33)*Math.exp(-t*32);
        const ring = metal ? .32*Math.sin(2*Math.PI*1140*t)*Math.exp(-t*15) +
          .18*Math.sin(2*Math.PI*1837*t)*Math.exp(-t*23) + .11*Math.sin(2*Math.PI*3080*t)*Math.exp(-t*39) : 0;
        wave[i] += level*(1-Math.exp(-t*2400))*(crack+body+ring);
      }
    }
    for (let i=0;i<wave.length;i++) wave[i] = Math.tanh(wave[i]*1.3);
    return buffer;
  }
  const rockHit = impactBuffer(true);
  const fallHit = impactBuffer(false);

  function blast() {
    const buffer = context.createBuffer(1, Math.round(rate * .92), rate);
    const wave = buffer.getChannelData(0);
    let rumble = 0;
    for (let i=0; i<wave.length; i++) {
      const t = i / rate;
      const noise = Math.random() * 2 - 1;
      rumble += (noise-rumble) * .095;
      wave[i] = Math.tanh(3*rumble + noise*Math.exp(-32*t) + .65*Math.sin(340*t + 14*(1-Math.exp(-23*t)))) *
        (1-Math.exp(-500*t)) * Math.exp(-5*t);
    }
    play(buffer,.52);
  }

  return {
    blast,
    rock: () => play(rockHit,.42),
    crunch: () => play(fallHit,.64),
    dig: () => play(shovels[Math.floor(Math.random() * shovels.length)], 0.50),
    pick: hard => play(stone, hard ? 0.45 : 0.38, hard ? 1.12 : 0.9),
    purchase,
    sale: () => play(saleChime,0.24),
    thrust, detectorPing,
  };
}
