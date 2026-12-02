const app = require('../backend/server');

module.exports = (req, res) => {
  req.url = '/';
  return app(req, res);
};
