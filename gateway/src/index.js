const { createServer } = require('./server');

const PORT = process.env.PORT || 3000;

const app = createServer();

app.listen(PORT, () => {
  console.log(`[GuardGate] running on port ${PORT}`);
});