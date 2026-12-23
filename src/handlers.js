// -----------------------------------------------------------------------------
// The SDK handlers, wired to the MagicMirrorApp (index.js calls it before
// connect(); the tests call it on the SDK's fake Gladys).
// -----------------------------------------------------------------------------

import { ACTIONS, SCENE_ACTIONS } from './constants.js';

export function registerHandlers(gladys, app, logger) {
  gladys.onScanRequest(() => app.scan());
  // Gladys has no value yet for the features of a device just created: sent again.
  gladys.onDeviceCreated(() => app.deviceCreated());
  gladys.onDeviceUpdated(() => app.deviceCreated());
  // Gladys -> mirror: the switches and the brightness, the message of a scene.
  gladys.onSetValue((device, feature, value) => app.setValue(feature?.external_id, value));
  gladys.onSceneAction(SCENE_ACTIONS.MESSAGE, (fields) => app.showMessage(fields));
  // The button of the Configuration screen.
  gladys.onAction(ACTIONS.TEST, () => app.testConnection());
  gladys.onConfigUpdated((config) => app.start(config));
  gladys.on('connected', () =>
    app.onConnected().catch((err) => logger.error(`Start failed (${err?.name ?? 'error'})`)),
  );
  gladys.handleShutdown(() => app.stop());
}
