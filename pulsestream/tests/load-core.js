'use strict';
const path = require('node:path');
const names = ['runtime', 'ring-buffer', 'query', 'stats', 'anomaly', 'trace', 'parsers', 'generator', 'engine'];
for (const name of names) require(path.join(__dirname, '../js/core', name + '.js'));
module.exports = globalThis.PulseStream.createRuntime(globalThis.PulseStream.core);
