'use strict';

const {languages} = require('./i18n.js');
const files = new Set(['index.html', 'style.css', 'i18n.js', ...Object.keys(languages).map(code => 'locales/' + code + '.js'),
  'lava.js', 'terrain.js', 'logic.js', 'terrain-mesh.js', 'world.js',
  'effects.js', 'field-samples.js', 'daylight.js', 'game.js', 'coop.js', 'vendor/three.min.js', 'vendor/LICENSE']);

module.exports = {files};
