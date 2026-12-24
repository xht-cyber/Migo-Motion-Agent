'use strict';

const http = require('node:http');
const { setTimeout: wait } = require('node:timers/promises');

const retryDelays = [0, 250, 500];
const transientErrors = new Set([
  'ABORT_ERR', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'ERR_STREAM_PREMATURE_CLOSE', 'ERR_FAILED', 'ERR_ABORTED',
  'ERR_TIMED_OUT', 'ERR_NETWORK_CHANGED', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_REFUSED', 'ERR_EMPTY_RESPONSE', 'MIGO_PAGE_LOAD_TIMEOUT',
]);

function probePage(origin) {
  return new Promise((resolve, reject) => {
    const request = http.get(new URL('/', origin), {
      agent: false,
      signal: AbortSignal.timeout(1200),
    }, response => {
      response.once('error', reject);
      response.once('end', () => {
        const status = response.statusCode;
        const isHtml = /^text\/html(?:;|$)/i.test(response.headers['content-type'] || '');
        if (status === 200 && isHtml) {
          resolve();
          return;
        }
        reject(Object.assign(Error(`HTTP ${status}, expected a desktop HTML page`), {
          code: 'MIGO_DESKTOP_HTTP',
          retryable: [408, 429, 500, 502, 503, 504].includes(status),
        }));
      });
      response.resume();
    });
    request.once('error', reject);
  });
}

async function navigate(window, origin) {
  let timer;
  try {
    await Promise.race([
      window.loadURL(origin),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(Error('Desktop page load timed out'), {
          code: 'MIGO_PAGE_LOAD_TIMEOUT',
        })), 5000);
      }),
    ]);
  } catch (error) {
    if (error.code === 'MIGO_PAGE_LOAD_TIMEOUT' && !window.isDestroyed()) {
      window.webContents.stop();
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function loadDesktopPage(window, origin, log) {
  for (const [index, delay] of retryDelays.entries()) {
    if (delay) await wait(delay);
    const attempt = index + 1;
    let stage = 'service';
    try {
      await probePage(origin);
      log(`desktop startup attempt=${attempt} local service ready ${origin}`);
      stage = 'page';
      await navigate(window, origin);
      log(`desktop startup attempt=${attempt} page loaded`);
      return;
    } catch (error) {
      const code = error.code || error.name;
      log(`desktop startup attempt=${attempt} stage=${stage} ${code}: ${error.message}`);
      const retryable = error.retryable || transientErrors.has(code);
      if (retryable && attempt < retryDelays.length && !window.isDestroyed()) continue;

      const message = stage === 'service' ? '本机服务未能提供界面页面' : '本机界面未能加载';
      throw Object.assign(Error(`${message}，已尝试 ${attempt} 次。`, { cause: error }), {
        code: 'MIGO_DESKTOP_STARTUP',
        stage,
        attempts: attempt,
      });
    }
  }
}

module.exports = { loadDesktopPage };
