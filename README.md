# Element Snip

Click banners and other page elements to hide them. Hidden items stay hidden on every future visit to that site, and every hide can be undone.

## Install (Chrome, Edge, Brave)

1. Unzip `element-snip.zip` to a folder you will keep (Chrome loads it from there, so do not delete it).
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `element-snip` folder.
4. Pin it: click the puzzle piece in the toolbar, then the pin next to Element Snip.

## Use

- Click the toolbar icon, then **Pick elements to hide**, or press **Alt+Shift+H** on any page.
- Hover to outline an element. Click to hide it. Keep clicking to hide more.
- **Up arrow** (or W) selects the parent, so you can grow the outline to cover a whole banner box. **Down arrow** (or S) goes back.
- **Esc** or **Done** stops picking. Clicks made while picking never reach the page.
- Each hide shows an **Undo** button for a few seconds. **Undo last** is also in the picker bar and the popup. Ctrl+Z works while picking.

## Getting something back

- Popup, **This site** tab: every hidden item with when it was hidden and whether it is on the current page.
  - **Peek** shows it for 4 seconds with a dashed outline, so you can tell what it is.
  - **Restore** removes that one rule for good.
  - **Restore all** clears the site (click twice to confirm).
- **Show everything on this site** turns the site's rules off without deleting them. Use it when a page stops working and you want to check whether a hidden item is the cause.
- **Pause on all sites** does the same everywhere.
- **All sites** tab lists every site with hidden items, with per-item restore, plus **Export backup** and **Import backup** (merges, never overwrites).

## How it works

Hiding adds a CSS rule (`display: none`) for that element, saved per site in the extension's local storage. Rules are applied at page start, so hidden items do not flash in. Nothing is sent anywhere.

Selectors are chosen to survive reloads: numbered ad IDs such as `div-gpt-ad-1787074769106-0` become a prefix match (`[id^="div-gpt-ad-"]`), and build-hashed class names such as `DisplayAd-module__sTp1BW__fixedFooter` keep only their stable parts. If a site redesigns, a rule may stop matching; the popup marks those "not on this page".

## Limits

- Chrome settings pages and the Chrome Web Store do not allow extensions.
- It hides elements; it does not block ad network requests. Ads still load in the background, you just do not see them.
- Tip for ad banners: hide the outer box (press Up until the whole bar is outlined), not the ad inside it, or an empty frame can be left behind.
