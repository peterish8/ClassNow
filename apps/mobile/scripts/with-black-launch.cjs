const { withAndroidStyles } = require('expo/config-plugins');

module.exports = function withBlackLaunch(config) {
  return withAndroidStyles(config, config => {
    const splash = config.modResults.resources.style.find(style => style.$.name === 'Theme.App.SplashScreen');
    if (!splash) throw new Error('The Android launch theme is missing.');

    // Android 12+ supplies the launcher icon unless the theme provides a splash drawable.
    const attributes = [
      { $: { name: 'android:windowSplashScreenBackground' }, _: '@color/splashscreen_background' },
      { $: { name: 'android:windowSplashScreenAnimatedIcon' }, _: '@android:color/transparent' },
    ];
    const names = new Set(attributes.map(attribute => attribute.$.name));
    splash.item = [...(splash.item ?? []).filter(item => !names.has(item.$.name)), ...attributes];
    return config;
  });
};
