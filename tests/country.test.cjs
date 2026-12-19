const assert = require('node:assert/strict');
const test = require('node:test');
const {createCoopServer} = require('../coop-server.cjs');

async function serve(t, options) {
  const server = createCoopServer({allowedOrigins:['https://example.test'],...options});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.shutdown());
  return 'http://127.0.0.1:' + server.address().port + '/country';
}

test('country endpoint only trusts the last hop from the configured proxy and never returns IPs', async t => {
  const url = await serve(t, {trustedProxy:'127.0.0.1',countryFor:ip => ip === '2001:db8::1' ? 'DE' : 'US'});
  const headers = {origin:'https://example.test','x-forwarded-for':'192.0.2.1, 2001:db8::1'};
  const response = await fetch(url,{headers});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('access-control-allow-origin'),headers.origin);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await response.json(),{country:'DE'});
  const denied = await fetch(url,{headers:{origin:'https://other.test'}});
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('access-control-allow-origin'),null);
  const bad = await fetch(url,{headers:{'x-forwarded-for':'bogus'}});
  assert.deepEqual(await bad.json(),{country:null});
});

test('direct connections ignore forwarded headers and unavailable GeoIP fails soft', async t => {
  const url = await serve(t, {countryFor:ip => ip === '127.0.0.1' ? 'IT' : 'US'});
  assert.deepEqual(await (await fetch(url,{headers:{'x-forwarded-for':'192.0.2.2'}})).json(),{country:'IT'});
  const disabled = await serve(t,{});
  assert.deepEqual(await (await fetch(disabled)).json(),{country:null});
});
