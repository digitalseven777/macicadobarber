const app = require('../../backend/server');

module.exports = (req, res) => {
  req.url = '/pagamentos/checkout';
  return app(req, res);
};
