// Vendabago entry point. Reads PORT and DATABASE_URL from the environment.
const { createStore } = require('./src/store');
const { createApp } = require('./src/app');

async function main() {
  await createStore();
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    console.log(`Vendabago is rolling on port ${port}`);
    console.log(process.env.DATABASE_URL ? 'Store: Postgres' : 'Store: local file (data/store.json)');
    if (!process.env.APP_PASSWORD) console.log('Note: APP_PASSWORD is not set — the app is open. Set it before going live.');
  });
}

main().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
