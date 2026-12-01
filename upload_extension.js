const fs = require('fs');
const path = require('path');
const https = require('https');

function resolveZipPath(version) {
  const argIdx = process.argv.indexOf('--zip');
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    return path.resolve(process.argv[argIdx + 1]);
  }
  if (process.env.EXTENSION_ZIP_PATH) {
    return path.resolve(process.env.EXTENSION_ZIP_PATH);
  }
  return path.join(
    __dirname,
    'dist',
    'artifacts',
    `sticky_tiktok_stickers_exporter-chrome-${version}.zip`
  );
}

async function main() {
  const configPath = path.join(__dirname, 'chrome-auth.json');
  if (!fs.existsSync(configPath)) {
    console.error('Error: chrome-auth.json no encontrado.');
    process.exit(1);
  }

  const pkgPath = path.join(__dirname, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version = pkg.version;

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const zipPath = resolveZipPath(version);

  if (!fs.existsSync(zipPath)) {
    console.error(
      `Error: No se encontró el ZIP en: ${zipPath}\nEjecuta "npm run build && npm run pack" o pasa --zip <ruta>.`
    );
    process.exit(1);
  }

  const zipBuffer = fs.readFileSync(zipPath);
  console.log(`[1/4] Archivo ZIP cargado: ${zipPath} (${zipBuffer.length} bytes)`);

  console.log('[2/4] Solicitando access_token a Google OAuth2...');
  const accessToken = await getAccessToken(
    config.client_id,
    config.client_secret,
    config.refresh_token
  );
  console.log('✔ Access token obtenido correctamente.');

  console.log(`[3/4] Subiendo paquete a Chrome Web Store (Item: ${config.extension_id})...`);
  const uploadResult = await uploadZip(config.extension_id, accessToken, zipBuffer);
  console.log('Resultado de la subida:', JSON.stringify(uploadResult, null, 2));

  if (uploadResult.uploadState === 'SUCCESS') {
    console.log(`✔ ¡El paquete v${version} fue subido con éxito!`);
    console.log('[4/4] Enviando a revisión (Publish)...');
    try {
      const publishResult = await publishItem(config.extension_id, accessToken);
      console.log('✔ ¡Enviado a revisión exitosamente!', JSON.stringify(publishResult, null, 2));
    } catch (err) {
      console.warn('Nota al publicar:', err.message);
    }
  } else {
    console.error('Error al subir el paquete:', uploadResult.itemError || uploadResult);
    process.exitCode = 1;
  }
}

function getAccessToken(clientId, clientSecret, refreshToken) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString();

    const req = https.request(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (json.access_token) {
              resolve(json.access_token);
            } else {
              reject(new Error(json.error_description || json.error || data));
            }
          } catch (e) {
            reject(e);
          }
        });
      }
    );

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

function uploadZip(itemId, accessToken, zipBuffer) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${itemId}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-goog-api-version': '2',
          'Content-Length': zipBuffer.length,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({ raw: data, statusCode: res.statusCode });
          }
        });
      }
    );

    req.on('error', reject);
    req.write(zipBuffer);
    req.end();
  });
}

function publishItem(itemId, accessToken) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${itemId}/publish`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-goog-api-version': '2',
          'Content-Length': 0,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({ raw: data, statusCode: res.statusCode });
          }
        });
      }
    );

    req.on('error', reject);
    req.end();
  });
}

main().catch((err) => {
  console.error('Error fatal:', err);
  process.exit(1);
});
