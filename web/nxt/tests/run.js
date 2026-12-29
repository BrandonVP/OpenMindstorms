/* Node tests for the OpenNXT browser core.  Run:  node web/nxt/tests/run.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, setTimeout, clearTimeout, TextDecoder, TextEncoder, Uint8Array, DataView, Map, Set, Promise, Date, Math, Number, String, Object, Array, Error, JSON, RegExp });
for (const f of ['protocol.js', 'transports.js', 'nxt.js', 'sim.js']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx, { filename: f });
const { protocol: P, NXT, sim: S } = ctx.OpenNXT;
const tests = []; const test = (n, f) => tests.push({ n, f });
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

test('framing', () => {
  eq(Array.from(P.build(P.T.DIRECT, P.CMD.PLAY_TONE, [...P.u16(440), ...P.u16(500)])), [0, 3, 0xb8, 1, 0xf4, 1]);
  const r = P.parseReply(Uint8Array.from([2, 0x0b, 0, 0x40, 0x1f])); assert.strictEqual(r.status, 0); assert.strictEqual(P.rdU16(r.payload, 0), 8000);
  eq(Array.from(P.btFrame(Uint8Array.from([0, 0x0b]))), [2, 0, 0, 0x0b]);
  assert.strictEqual(P.cstr(P.name20('prog.rxe')), 'prog.rxe');
  assert.throws(() => P.name20('this-name-is-far-too-long.rxe'));
  assert.strictEqual(P.sensorTypeCode('ultrasonic'), 0x0B);
  assert.strictEqual(P.motorPort('C'), 2);
  assert.strictEqual(P.rdI8(0xCE), -50);
});

test('identity and sound', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  const i = await nxt.deviceInfo(); assert.strictEqual(i.name, 'NXT'); assert.strictEqual(i.btAddress, '00:16:53:02:C8:E0');
  eq(await nxt.firmwareVersion(), { protocol: '1.124', firmware: '1.31' });
  assert.strictEqual(await nxt.batteryMv(), 8000);
  await nxt.setBrickName('Robbie'); assert.strictEqual((await nxt.deviceInfo()).name, 'Robbie');
  await nxt.playTone(880, 250); await nxt.playSoundFile('Woops.rso');
  eq(t.nxt.sounds, [{ hz: 880, ms: 250 }, 'Woops.rso']);
  await assert.rejects(() => nxt.playSoundFile('nope.rso'), e => e.name === 'NxtError' && e.status === 0xBD);
  await nxt.playTone(440, 100, false); assert.strictEqual(t.txLog[t.txLog.length - 1][0], 0x80); assert.strictEqual(t.queue.length, 0);
});

test('motors', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  await nxt.motorRun('B', 50, 360);
  const s = await nxt.getOutputState('B'); assert.strictEqual(s.power, 50); assert.strictEqual(s.tachoLimit, 360); assert.strictEqual(s.tachoCount, 360);
  await nxt.motorRun('A', -30); assert.strictEqual((await nxt.getOutputState('A')).tachoCount, -360);
  await nxt.motorsSync(60, 25, 720); const c = await nxt.getOutputState('C'); assert.strictEqual(c.regulation, 2); assert.strictEqual(c.turnRatio, 25);
  await nxt.motorStop('B', false); assert.strictEqual((await nxt.getOutputState('B')).mode, 0);
  await nxt.resetMotorPosition('A'); assert.strictEqual((await nxt.getOutputState('A')).tachoCount, 0);
  await nxt.motorsStop(); assert.strictEqual((await nxt.getOutputState('C')).power, 0);
});

test('sensors, ultrasonic, messages, programs', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  await nxt.setInputMode(1, 'touch'); const v = await nxt.getInputValues(1); assert.strictEqual(v.typeName, 'touch'); assert.strictEqual(v.modeName, 'bool');
  t.nxt.sensors[0].scaled = 1; assert.strictEqual(await nxt.sensorValue(1), 1);
  await nxt.ultrasonicSetup(4); t.nxt.ultrasonicCm[3] = 23; assert.strictEqual(await nxt.ultrasonicCm(4), 23);
  t.nxt.ultrasonicCm[3] = 255; assert.strictEqual(await nxt.ultrasonicCm(4), null);
  assert.strictEqual(await nxt.messageRead(0), null); await nxt.messageWrite(0, 'hello'); assert.strictEqual(await nxt.messageRead(0), 'hello');
  assert.strictEqual(await nxt.currentProgram(), null); await nxt.startProgram('Untitled-1.rxe'); assert.strictEqual(await nxt.currentProgram(), 'Untitled-1.rxe');
  await nxt.stopProgram(); await nxt.stopProgram(); assert.strictEqual(await nxt.currentProgram(), null);
});

test('files', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  eq((await nxt.listFiles()).map(f => f.name), ['Untitled-1.rxe', 'Woops.rso']);
  eq(await nxt.listFiles('*.ric'), []);
  const data = new Uint8Array(768); for (let i = 0; i < 768; i++) data[i] = i & 0xFF;
  let last = 0; await nxt.upload('test.rxe', data, p => { last = p; });
  assert.strictEqual(last, 768); eq(Array.from(t.nxt.files['test.rxe']), Array.from(data));
  const opens = t.nxt.log.filter(e => e.cmd === P.CMD.OPEN_WRITE || e.cmd === P.CMD.OPEN_WRITE_LINEAR); assert.strictEqual(opens[opens.length - 1].cmd, P.CMD.OPEN_WRITE_LINEAR);
  eq(Array.from(await nxt.download('test.rxe')), Array.from(data));
  await nxt.upload('log.txt', new TextEncoder().encode('1,2,3'));
  await nxt.deleteFile('test.rxe'); await assert.rejects(() => nxt.deleteFile('test.rxe'), e => e.status === 0x87);
  assert.strictEqual((await nxt.deviceInfo()).freeFlash, 100000 - 5);
});

test('expected answers are not counted as errors', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  await nxt.listFiles(); await nxt.listFiles('*.ric');
  await nxt.upload('new.rxe', new Uint8Array(100)); await nxt.upload('new.rxe', new Uint8Array(120));
  assert.strictEqual(nxt.stats.errors, 0);
  eq(Object.keys(t.nxt.handles), []);                      // every search and file handle closed again
  // a brick that closes the search handle itself when the list ends (the real firmware may)
  const next = t.nxt.c87; t.nxt.c87 = function (a) { const r = next.call(this, a); if (r[0] === 0x83) { delete this.handles[a[0]]; r[0] = 0x87; } return r; };
  eq((await nxt.listFiles()).map(f => f.name), ['Untitled-1.rxe', 'Woops.rso', 'new.rxe']);
  assert.strictEqual(nxt.stats.errors, 0);
  await assert.rejects(() => nxt.deleteFile('nope.rxe'), e => e.status === 0x87);   // a real failure still counts
  assert.strictEqual(nxt.stats.errors, 1);
});

test('self test: motors found by their rotation count, sensor ports reported', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t);
  t.nxt.motorAttached = [true, false, true];
  await nxt.setInputMode(1, 'touch'); t.nxt.sensors[0].scaled = 1;
  await nxt.ultrasonicSetup(4); t.nxt.ultrasonicCm[3] = 23;
  t.nxt.motorStep = 6;                                     // motors turn 6 degrees per status read, like a real one being watched
  const steps = []; const r = await nxt.selfTest({ settleMs: 0, timeoutMs: 30, onStep: s => steps.push(s) });
  eq(r.motors.map(m => [m.port, m.moved]), [['A', true], ['B', false], ['C', true]]);
  eq([r.motors[0].out, r.motors[0].off], [18, 0]);         // braked just past 15 degrees, then driven back to where it started
  eq(t.nxt.motors.map(m => m.rot), [0, 0, 0]);
  for (const p of ['A', 'B', 'C']) { const s = await nxt.getOutputState(p); assert.strictEqual(s.mode, 0); assert.strictEqual(s.runState, 0); }   // all left coasting
  eq(r.sensors.map(s => [s.port, s.set, s.typeName]), [[1, true, 'touch'], [2, false, 'none'], [3, false, 'none'], [4, true, 'ultrasonic']]);
  assert.strictEqual(r.sensors[0].scaled, 1); assert.strictEqual(r.sensors[3].cm, 23);
  eq(r.files.map(f => f.name), ['Untitled-1.rxe', 'Woops.rso']);
  eq(steps, ['Reading sensor ports', 'Checking motor A', 'Checking motor B', 'Checking motor C', 'Listing files']);
  assert.strictEqual(nxt.stats.errors, 0);
  // a link that dies mid-test still reports the failure
  t.nxt.handle = () => null; nxt.timeout = 20;
  await assert.rejects(() => nxt.selfTest({ settleMs: 0 }), /no reply/);
});

test('motor check stops the motor itself instead of trusting the brick\'s degree limit', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t); t.nxt.motorStep = 5;
  await nxt.resetMotorPosition('B'); t.nxt.motors[1].rot = -400;                    // any starting count, negative too
  const r = await nxt.probeMotor('B', { settleMs: 0 });
  eq([r.moved, r.out, r.off], [true, 15, 0]); assert.strictEqual(t.nxt.motors[1].rot, -400);
  const sets = t.nxt.log.filter(e => e.cmd === P.CMD.SET_OUTPUT_STATE).map(e => [P.rdI8(e.args[1]), e.args[2], P.rdU32(e.args, 6)]);
  eq(sets, [[40, 7, 60], [0, 7, 0], [-40, 7, 60], [0, 7, 0], [0, 0, 0]]);           // out, brake, back, brake, coast
  // a motor wired the other way round counts backwards: still found, still returned
  const c06 = t.nxt.c06; t.nxt.c06 = function (a) { const m = this.motors[a[0]]; const before = m.rot; const out = c06.call(this, a); const d = m.rot - before; m.rot = before - d; return c06.call(Object.assign(Object.create(this), { motorStep: 0 }), a); };
  const r2 = await nxt.probeMotor('B', { settleMs: 0 });
  eq([r2.moved, r2.out, r2.off], [true, 15, 0]);
  // a motor that turns in real time (the simulator in the page): 360 degrees a second at power 40
  t.nxt.c06 = c06; t.nxt.motorStep = 0; t.nxt.motorRate = 900;
  const r4 = await nxt.probeMotor('B', { settleMs: 0 });
  assert.ok(r4.moved && r4.out >= 15 && r4.out <= 40 && r4.off <= 25, JSON.stringify(r4));
  t.nxt.motorRate = 0; t.nxt.motorStep = 5;
  // nothing on the port: gives up after the timeout, no return leg
  t.nxt.c06 = c06; t.nxt.motorAttached[1] = false; t.nxt.log.length = 0;
  const r3 = await nxt.probeMotor('B', { settleMs: 0, timeoutMs: 30 });
  eq([r3.moved, r3.out], [false, 0]);
  assert.strictEqual(t.nxt.log.filter(e => e.cmd === P.CMD.SET_OUTPUT_STATE).length, 3);   // out, brake, coast
});

test('timeouts and unknown commands', async () => {
  const t = new S.SimTransport(); const nxt = new NXT(t); nxt.timeout = 20;
  await assert.rejects(() => nxt.call(P.T.DIRECT, 0x7F), e => e.status === 0xBE);
  t.nxt.handle = () => null;
  await assert.rejects(() => nxt.batteryMv(), /no reply/);
});

(async () => {
  let failed = 0;
  for (const t of tests) { try { await t.f(); console.log('ok   ' + t.n); } catch (e) { failed++; console.log('FAIL ' + t.n + '\n     ' + (e.stack || e)); } }
  console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
  process.exit(failed ? 1 : 0);
})();
