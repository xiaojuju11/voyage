'use strict';
const { startTestServer } = require('./test-server');
startTestServer().then(base => {
  process.env.TEST_BASE = base;
  require('./smoke-test');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
