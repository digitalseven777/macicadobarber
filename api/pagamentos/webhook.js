const app = require('../../backend/server');

module.exports = (req, res) => {
  const queryIndex = (req.url || '').indexOf('?');
  const queryString = queryIndex >= 0 ? req.url.slice(queryIndex) : '';
  req.url = `/pagamentos/webhook${queryString}`;
  return app(req, res);
};
