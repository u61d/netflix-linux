const { components } = require('electron');

// first launch has to download it. open the window anyway if that takes too long
const READY_TIMEOUT_MS = 20_000;

// components is castlabs only, and it's on electron itself, not on app
async function waitForWidevine(logger, timeoutMs = READY_TIMEOUT_MS) {
  if (!components || typeof components.whenReady !== 'function') {
    logger.warn('Widevine components not available');
    return false;
  }

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });

  try {
    const result = await Promise.race([components.whenReady(), timeout]);
    if (result === 'timeout') {
      logger.warn('Widevine is still installing; videos may not play until it is done');
      return false;
    }

    const version = components.status()[components.WIDEVINE_CDM_ID]?.version;
    logger.info(`Widevine CDM ready (${version || 'unknown version'})`);
    return true;
  } catch (error) {
    const details = (error.errors || []).map((entry) => entry.message).join('; ');
    logger.error('Widevine CDM failed to install:', details || error.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { waitForWidevine };
