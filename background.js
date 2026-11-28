// Element Snip background worker: keyboard shortcut and toolbar badge.

async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (e) {
    // Tab was open before the extension was installed: inject the script, then retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-picker') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try { await sendToTab(tab.id, { type: 'toggle-picker' }); } catch (e) { /* restricted page */ }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'count' && sender.tab) {
    chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#ff3b6b' });
    chrome.action.setBadgeText({ tabId: sender.tab.id, text: msg.n ? String(msg.n) : '' });
  }
});
