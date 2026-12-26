// Shared selectors for the Invest Connector settings page UI tests.
// Keep element ids out of individual specs so a markup rename is one edit.

export const TAB_NAMES = ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced'];

export const SELECTORS = {
  tablist: '[role="tablist"]',
  tab: (name) => `.tab[data-tab="${name}"]`,
  tabPanel: (name) => `#tab-${name}`,
  saveButton: (tab) => `#btn-save-${tab}`,
  toast: '#toast',
  toastText: '#toast .toast-text',
  engineStatus: '#engineStatus',
  engineDetail: '#engineDetail',
  brokerOutput: '#brokerTestOutput',
  positionAlerts: '#positionAlerts',
  alertForm: '#alertForm',

};

export const DEFAULT_FIELDS = {
  dataDir: 'dataDir',
  logLevel: 'logLevel',
  baseCurrency: 'baseCurrency',
  defaultTakeProfit: 'defaultTakeProfit',
  defaultStopLoss: 'defaultStopLoss',
  trailingStop: 'trailingStop',
  alertSymbol: 'alertSymbol',
};
