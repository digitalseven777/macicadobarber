const app = require('../../backend/server');

module.exports = (req, res) => {
  const reservaId = String(req.query?.reservaId || '');
  req.url = `/pagamentos/status/${encodeURIComponent(reservaId)}`;
  return app(req, res);
};
