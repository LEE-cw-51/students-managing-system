/**
 * Workspace settings (Settings rows): read map, merge-save, single-key save, connector disconnect.
 * Owns Settings table writes and mcp_write_mode / real_name_ai normalization on save.
 * Server-only: reads tables.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: table, saveTable, now.
 * Callers run commands inside the service transaction.
 */
LMS.createSettings = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function settings() {
    return LMS.settingsFromRows(table('Settings'));
  }

  function getSettings() {
    return settings();
  }

  function saveSettings(map) {
    var current = settings();
    var storedMode = current.mcp_write_mode;
    var storedRealName = current.real_name_ai;
    var storedRealNameAt = current.real_name_ai_at;
    // Only the keys the settings screen owns. Anything else in the map is ignored: the browser sends
    // this map, and keys such as mcp_token_version or real_name_ai_at are the server's to write.
    LMS.EDITABLE_SETTINGS.forEach(function (k) {
      if (map && Object.prototype.hasOwnProperty.call(map, k)) current[k] = map[k];
    });
    current.mcp_write_mode = LMS.mcpWriteModeToStore(map, storedMode);
    if (map && Object.prototype.hasOwnProperty.call(map, 'real_name_ai')) {
      var turnedOn = LMS.realNameAiOn(map.real_name_ai);
      var wasOn = LMS.realNameAiOn(storedRealName);
      current.real_name_ai = turnedOn ? 'on' : 'off';
      if (!turnedOn) current.real_name_ai_at = '';
      else if (!wasOn) current.real_name_ai_at = String(ctx.now());
      else current.real_name_ai_at = LMS.toStr(storedRealNameAt);
    } else {
      current.real_name_ai = LMS.realNameAiOn(storedRealName) ? 'on' : 'off';
      current.real_name_ai_at = LMS.toStr(storedRealNameAt);
    }
    saveTable('Settings', LMS.settingsToRows(current));
    return current;
  }

  /**
   * "Claude 연결 끊기": every access the connector was given stops working, because tokens carry the
   * version they were issued under (lib/oauth.js). The server counts; the caller sends nothing.
   */
  function disconnectAllMcpConnections() {
    var current = settings();
    var version = parseInt(current.mcp_token_version, 10);
    current.mcp_token_version = String(isFinite(version) && version >= 0 ? version + 1 : 1);
    saveTable('Settings', LMS.settingsToRows(current));
    return { mcp_token_version: current.mcp_token_version };
  }

  function saveSetting(key, value) {
    var obj = {};
    obj[key] = value;
    return saveSettings(obj);
  }

  return {
    settings: settings,
    getSettings: getSettings,
    saveSettings: saveSettings,
    saveSetting: saveSetting,
    disconnectAllMcpConnections: disconnectAllMcpConnections
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
