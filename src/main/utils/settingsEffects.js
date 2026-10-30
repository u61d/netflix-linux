/**
 * Brings the running integrations into line with whatever the settings
 * currently say.
 *
 * The settings handler reacts to individual changes, which is the right shape
 * when one toggle moves. This one is for when the whole set changes at once,
 * which is what switching profile does.
 */
function applyIntegrationSettings(ctx) {
  const { store } = ctx;

  const rpc = ctx.getManager('rpc');
  if (rpc) {
    if (store.get('discordEnabled', true)) rpc.start();
    else rpc.stop();
  }

  const mpris = ctx.getManager('mpris');
  if (mpris) {
    if (store.get('mprisEnabled', true)) mpris.start();
    else mpris.stop();
  }

  const statsOverlay = ctx.getService('statsOverlay');
  if (statsOverlay) {
    if (store.get('showDetailedStats', false)) statsOverlay.start();
    else statsOverlay.stop();
  }

  const healthReminder = ctx.getService('healthReminder');
  if (healthReminder) {
    if (store.get('healthReminder', false)) healthReminder.start();
    else healthReminder.stop();
  }

  ctx.getService('subtitleStyle')?.apply();
  ctx.getManager('menu')?.update();
}

module.exports = { applyIntegrationSettings };
