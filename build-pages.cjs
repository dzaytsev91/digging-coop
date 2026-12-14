'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {files} = require('./web-assets.cjs');

async function build() {
  const value = process.env.COOP_WSS_URL?.trim() ?? '';
  let endpoint = '';
  if (value) {
    const url = new URL(value);
    if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) {
      throw new Error('COOP_WSS_URL must be a public wss:// endpoint');
    }
    endpoint = url.href;
  }
  const output = path.join(__dirname,'dist');
  await fs.mkdir(output,{recursive:true});
  for (const name of files) {
    const destination = path.join(output,name);
    await fs.mkdir(path.dirname(destination),{recursive:true});
    const source = path.join(__dirname,name);
    if (name === 'index.html') {
      const html = await fs.readFile(source,'utf8');
      await fs.writeFile(destination,html.replace('name="coop-socket" content=""',
        () => 'name="coop-socket" content="' + endpoint.replaceAll('&','&amp;').replaceAll('"','&quot;') + '"'));
    } else await fs.copyFile(source,destination);
  }
  await fs.writeFile(path.join(output,'.nojekyll'),'');
}

build().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
