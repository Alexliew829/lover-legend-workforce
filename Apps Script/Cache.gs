/*************************************************
 * Lover Legend Workforce ERP
 * Cache.gs — V2.3 Stable
 *************************************************/

const WORKFORCE_CACHE_SECONDS_ = 600;
const WORKFORCE_CACHE_KEYS_ = {
  WORKERS: "ll_workforce_workers_v330",
  ADVANCES: "ll_workforce_advances_v330",
  PAYROLLS: "ll_workforce_payrolls_v330"
};

function cacheRead_(key) {
  try {
    const text = CacheService.getScriptCache().get(key);
    return text ? JSON.parse(text) : null;
  } catch (error) {
    return null;
  }
}

function cacheWrite_(key, value, seconds) {
  try {
    const text = JSON.stringify(value);
    if (text.length < 95000) {
      CacheService.getScriptCache().put(key, text, Number(seconds) || WORKFORCE_CACHE_SECONDS_);
    }
  } catch (error) {}
  return value;
}

function cacheRemove_(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  try {
    CacheService.getScriptCache().removeAll(list.filter(Boolean));
  } catch (error) {}
}

function getWorkforceDataRevision_() {
  const props = PropertiesService.getScriptProperties();
  return props.getProperty("WORKFORCE_DATA_REVISION_V2") || "1";
}

function touchWorkforceDataRevision_() {
  const props = PropertiesService.getScriptProperties();
  const next = String((Number(props.getProperty("WORKFORCE_DATA_REVISION_V2")) || 1) + 1);
  props.setProperty("WORKFORCE_DATA_REVISION_V2", next);
  return next;
}

function dashboardCacheKey_(monthKey) {
  return "ll_dashboard_v330_" + getWorkforceDataRevision_() + "_" + String(monthKey || "");
}

function clearWorkforceCache_() {
  cacheRemove_(Object.keys(WORKFORCE_CACHE_KEYS_).map(key => WORKFORCE_CACHE_KEYS_[key]));
  touchWorkforceDataRevision_();
  return true;
}
