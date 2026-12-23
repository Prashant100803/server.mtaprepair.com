// PM2 process manager config: keeps the API running and restarts it automatically after a crash,
// out-of-memory, or a server reboot (with `pm2 startup` + `pm2 save` on Linux).
//   npm install -g pm2
//   pm2 start ecosystem.config.cjs --env production
//   pm2 save && pm2 startup        # start on boot (Linux)
//   pm2 logs mtap-api / pm2 status / pm2 restart mtap-api
//
// Run exactly ONE instance: login attempt limits, contact-form tokens and live-tracking socket
// rooms are kept in memory. (Scaling out needs a shared store such as Redis first.)
module.exports = {
  apps: [
    {
      name: 'mtap-api',
      cwd: __dirname,
      script: 'src/index.js',
      node_args: '--import ./src/instrument.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      min_uptime: '10s',          // a start that dies within 10 s counts as a failed start
      max_restarts: 15,           // stop retrying after 15 rapid failures (crash loop) instead of spinning forever
      restart_delay: 3000,
      exp_backoff_restart_delay: 200,
      max_memory_restart: '512M',
      kill_timeout: 8000,
      env: { NODE_ENV: 'development' },
      env_production: { NODE_ENV: 'production' }
    }
  ]
};
