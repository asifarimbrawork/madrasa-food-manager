import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createDatabase } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3001);
const db = createDatabase();
const app = createApp(db);

// Serve Android APK for easy phone download over local Wi-Fi
app.get('/madrasa-food-manager.apk', (req, res) => {
  const apkPath = path.join(process.cwd(), 'madrasa-food-manager.apk');
  if (!fs.existsSync(apkPath)) {
    return res.status(404).send('APK not found');
  }
  res.download(apkPath, 'madrasa-food-manager.apk');
});

// Serve built React app in production if dist/ exists
const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Madrasa Food & Payment Server running at http://localhost:${PORT}`);
});
