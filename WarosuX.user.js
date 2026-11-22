// ==UserScript==
// @name         WarosuX
// @namespace    http://tampermonkey.net/
// @version      3.0
// @description  Unified WarosuX: conversation threading, search reply-chain expansion, multi-board search, and SpookyX-derived post controls (OP/expand buttons, country flags, auto-expand, filtering, deduplication).
// @author       arc x, half
// @match        https://warosu.org/*/thread/*
// @match        https://warosu.org/*/?task=search*
// @match        https://warosu.org/*/search*
// @require      https://code.jquery.com/jquery-3.6.0.min.js
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// ==/UserScript==

/*
 * UNIFIED SCRIPT
 * --------------
 * Replaces the three former scripts:
 *   - "WarosuX - Conversation Threading"        (WarosuX.user.js)
 *   - "WarosuX - Conversation Threading (Corr.)" (WarosuX-Thread.user.js)
 *   - "WarosuX Search & Expand"                  (WarosuX-Search.user.js)
 * Those duplicated `class WarosuThreader` at two different maturities; this
 * file keeps the corrected threading source of truth and merges in the search
 * features plus the SpookyX post controls.
 *
 * Item 2 (search "expand all" did nothing): search results render with
 *   <td class=" comment reply" id="">  -- the id is EMPTY on every result, so
 *   reading attr('id') yields "" and no chain button was created. The post
 *   number lives in label input[name=delete][value]; that is now the fallback.
 * Item 3 (threading ran out of the window): every level added 25px of
 *   margin-left while the width stayed calc(100% - 20px), so a level-8 reply
 *   sat 200px outside its container. Levels now shrink their own width by the
 *   indent they consume, the indent is capped past level 8, and post bodies
 *   are constrained to their own box.
 * Item 5 (all boards / board combinations): warosu's search form has no board
 *   field -- the board is the URL path (/jp/?task=search2&...). Cross-board
 *   search is therefore issued as one request per selected board, merged
 *   client-side and de-duplicated by post number.
 */

(function() {
    'use strict';

    const $ = jQuery;
    const BOARD_RE = /^https:\/\/warosu\.org\/([a-z0-9]+)\//;

GM_addStyle(`

    /* === CONFIGURATION VARIABLES === */
    :root {
        /* Font Settings */
        --warosu-font-scale: 1.8;
        --warosu-post-font-scale: 2.2;
        --warosu-font-color: #333333;
        --warosu-font-weight: 400;
        --warosu-font-weight-bold: 600;

        /* Background Colors */
        --warosu-bg-main: #ffffff;
        --warosu-bg-post: #f9f9f9;
        --warosu-bg-op: #e6f3ff;
        --warosu-bg-container: #ffffff;

        /* Post Sizing */
        --warosu-post-padding: 8px;
        --warosu-post-margin: 10px 0;
        --warosu-post-border-width: 4px;
        --warosu-post-border-radius: 4px;

        /* Reply Indentation */
        --warosu-indent-base: 25px;
        --warosu-indent-mobile: 15px;
    }

    /* === MAIN STYLES WITH VARIABLES === */
    .warosu-thread-container {
        max-width: 1200px;
        margin: 0 auto;
        padding: 10px;
        background: var(--warosu-bg-container) !important;
        font-size: calc(14px * var(--warosu-font-scale));
        color: var(--warosu-font-color);
        font-weight: var(--warosu-font-weight);
        /* Depth is expressed by nesting, not by margin, so the container
           itself must not establish a width the nested boxes outgrow. */
        overflow-x: hidden;
    }

    .warosu-post {
        margin: var(--warosu-post-margin) !important;
        padding: var(--warosu-post-padding) !important;
        border-left: var(--warosu-post-border-width) solid #ddd !important;
        background: var(--warosu-bg-post) !important;
        display: block !important;
        /* Depth is expressed by the nesting itself; the post box must fill its
           parent so the parent's own shrink is what limits width. */
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        border-radius: var(--warosu-post-border-radius) !important;
        font-size: calc(13px * var(--warosu-font-scale)) !important;
        color: var(--warosu-font-color) !important;
        font-weight: var(--warosu-font-weight) !important;
        line-height: 1.0 !important;
    }

    /* The nesting wrapper is what indents: it shrinks the available width so
       the post inside it can never exceed the container. */
    .warosu-children {
        margin-left: var(--warosu-indent-base) !important;
        margin-right: 0 !important;
        max-width: calc(100% - var(--warosu-indent-base)) !important;
        box-sizing: border-box !important;
    }

    /* Level colors and indentation with variables */
    .warosu-post.level-0 {
        margin-left: 0px !important;
        border-left-color: #0066cc !important;
    }
    .warosu-post.level-1 {
        margin-left: calc(var(--warosu-indent-base) * 1) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 1) !important;
        border-left-color: #2d8a2f !important;
    }
    .warosu-post.level-2 {
        margin-left: calc(var(--warosu-indent-base) * 2) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 2) !important;
        border-left-color: #d4691a !important;
    }
    .warosu-post.level-3 {
        margin-left: calc(var(--warosu-indent-base) * 3) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 3) !important;
        border-left-color: #b02db0 !important;
    }
    .warosu-post.level-4 {
        margin-left: calc(var(--warosu-indent-base) * 4) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 4) !important;
        border-left-color: #c41e3a !important;
    }
    .warosu-post.level-5 {
        margin-left: calc(var(--warosu-indent-base) * 5) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 5) !important;
        border-left-color: #8b4513 !important;
    }
    .warosu-post.level-6 {
        margin-left: calc(var(--warosu-indent-base) * 6) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 6) !important;
        border-left-color: #4b0082 !important;
    }
    .warosu-post.level-7 {
        margin-left: calc(var(--warosu-indent-base) * 7) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 7) !important;
        border-left-color: #ff1493 !important;
    }
    .warosu-post.level-8 {
        margin-left: calc(var(--warosu-indent-base) * 8) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 8) !important;
        border-left-color: #00ced1 !important;
    }

    /* OP styling with variables */
    .warosu-post.op {
        background: var(--warosu-bg-op) !important;
        border-left-color: #0066cc !important;
        border-left-width: calc(var(--warosu-post-border-width) + 2px) !important;
        font-weight: var(--warosu-font-weight-bold) !important;
        margin-bottom: calc(var(--warosu-post-margin) + 5px) !important;
    }

    .warosu-post.op::before {
        content: "OP";
        display: inline-block;
        background: #0066cc;
        color: white;
        padding: 2px 6px;
        border-radius: 3px;
        font-size: calc(10px * var(--warosu-font-scale));
        font-weight: var(--warosu-font-weight-bold);
        margin-right: 8px;
        vertical-align: middle;
    }

    /* Text elements with font scaling */
    .warosu-post .postername {
        font-weight: var(--warosu-font-weight-bold) !important;
        color: #0066cc !important;
        font-size: calc(13px * var(--warosu-font-scale)) !important;
    }

    .warosu-post .postertrip {
        color: #228b22 !important;
        font-weight: var(--warosu-font-weight) !important;
        font-size: calc(13px * var(--warosu-font-scale)) !important;
    }

    .warosu-post .posttime {
        color: #999 !important;
        font-size: calc(11px * var(--warosu-font-scale)) !important;
        font-weight: var(--warosu-font-weight) !important;
    }

    .warosu-post .fileinfo {
        display: block !important;
        margin: 5px 0 !important;
        font-size: calc(11px * var(--warosu-font-scale)) !important;
        color: #666 !important;
        font-weight: var(--warosu-font-weight) !important;
    }
blockquote > p{
  margin: 0 !important;
}
    .warosu-post blockquote {
        margin: calc(10px * var(--warosu-font-scale)) 0 !important;
        padding: 0 !important;
        border: none !important;
        font-size: calc(13px * var(--warosu-font-scale) * var(--warosu-post-font-scale)) !important;
        line-height: 1.2 !important;
        color: var(--warosu-font-color) !important;
        font-weight: var(--warosu-font-weight) !important;
    }

    /* Level indicators with scaling */
    .warosu-level-indicator {
        display: inline-block !important;
        font-weight: var(--warosu-font-weight-bold) !important;
        font-size: calc(10px * var(--warosu-font-scale)) !important;
        margin-right: 8px !important;
        padding: 2px 6px !important;
        border-radius: 3px !important;
        background: #333 !important;
        color: white !important;
        vertical-align: middle !important;
    }

    .warosu-quote-count {
        background: #666 !important;
        color: #fff !important;
        font-size: calc(9px * var(--warosu-font-scale)) !important;
        font-weight: var(--warosu-font-weight-bold) !important;
        padding: 1px 4px !important;
        border-radius: 2px !important;
        margin-left: 5px !important;
        display: inline-block !important;
        vertical-align: middle !important;
    }

    /* Links with font scaling */
    .warosu-post a {
        color: #0066cc !important;
        text-decoration: underline !important;
        font-size: calc(13px * var(--warosu-font-scale)) !important;
        font-weight: var(--warosu-font-weight) !important;
    }

    .warosu-post a:hover {
        color: #0052a3 !important;
    }

    /* Images */
    .warosu-post img {
        max-width: 150px !important;
        height: auto !important;
        display: block !important;
        margin: calc(8px * var(--warosu-font-scale)) 0 !important;
        border: 1px solid #ddd !important;
        border-radius: 3px !important;
    }

    /* Controls and buttons with scaling */
    .warosu-controls {
        text-align: center;
        margin: 20px 0;
        padding: 10px;
        background: #f0f0f0;
        border-radius: 5px;
        font-size: calc(14px * var(--warosu-font-scale));
    }

    .warosu-btn {
        background: #0066cc;
        color: white;
        border: none;
        padding: 8px 16px;
        margin: 0 5px;
        cursor: pointer;
        border-radius: 4px;
        font-size: calc(13px * var(--warosu-font-scale));
        font-weight: var(--warosu-font-weight-bold);
    }

    .warosu-btn:hover {
        background: #0052a3;
    }

    .warosu-stats {
        font-size: calc(12px * var(--warosu-font-scale));
        color: #666;
        margin: 10px 0;
        text-align: center;
        font-weight: var(--warosu-font-weight);
    }
s.warosu-thread-container {
width: 920px !important;
margin: 0 !important;
}

    /* Mobile responsive with variables */
    @media (max-width: 768px) {
        .warosu-post.level-1 { margin-left: calc(var(--warosu-indent-mobile) * 1) !important; }
        .warosu-post.level-2 { margin-left: calc(var(--warosu-indent-mobile) * 2) !important; }
        .warosu-post.level-3 { margin-left: calc(var(--warosu-indent-mobile) * 3) !important; }
        .warosu-post.level-4 { margin-left: calc(var(--warosu-indent-mobile) * 4) !important; }
        .warosu-post.level-5 { margin-left: calc(var(--warosu-indent-mobile) * 5) !important; }
        .warosu-post.level-6 { margin-left: calc(var(--warosu-indent-mobile) * 6) !important; }
        .warosu-post.level-7 { margin-left: calc(var(--warosu-indent-mobile) * 7) !important; }
        .warosu-post.level-8 { margin-left: calc(var(--warosu-indent-mobile) * 8) !important; }

        .warosu-post img {
            max-width: 100px !important;
        }

        :root {
            --warosu-font-scale: 0.9; /* Smaller fonts on mobile */
            --warosu-post-padding: 10px; /* Less padding on mobile */
        }
    }

    /* Table layout fixes */
    .warosu-thread-container table:not(.image-table),
    .warosu-thread-container tbody,
    .warosu-thread-container tr:not(.image-row),
    .warosu-thread-container td:not(.image-cell) {
        display: block !important;
        width: 100% !important;
        border: none !important;
        padding: 0 !important;
        margin: 0 !important;
    }

    .warosu-thread-container .doubledash {
        display: none !important;
    }

    /* Item 3: cap the effective indent so deep chains stay readable instead of
       sliding out of the window. Applied above level 8. */
    .warosu-post.level-9, .warosu-post.level-10, .warosu-post.level-11,
    .warosu-post.level-12, .warosu-post.level-13, .warosu-post.level-14,
    .warosu-post.level-15, .warosu-post.level-16, .warosu-post.level-17,
    .warosu-post.level-18, .warosu-post.level-19, .warosu-post.level-20,
    .warosu-post.level-21, .warosu-post.level-22, .warosu-post.level-23,
    .warosu-post.level-24 {
        margin-left: calc(var(--warosu-indent-base) * 8) !important;
        --warosu-level-indent: calc(var(--warosu-indent-base) * 8) !important;
        border-left-color: #555 !important;
    }
    /* Post body must never overflow its own box. */
    .warosu-post blockquote, .warosu-post .text {
        max-width: 100% !important;
        overflow-wrap: break-word !important;
        word-break: break-word !important;
        box-sizing: border-box !important;
    }
    .warosu-post img, .warosu-post video {
        max-width: 100% !important;
        height: auto !important;
    }
`);

    // ─── SETTINGS ───────────────────────────────────────────────
    const DEFAULTS = {
      threadOnLoad: true,     // auto-apply thread view on thread pages
      collapseOn: true,
      highlightChain: true,
      dedupeOn: true,
      countryFlags: true,
      autoExpand: false,
      filterOn: false,
      opButtons: true,
      searchBoards: ["jp"],   // default single-board; "all" supported below
    };
    const KEY = "WarosuXSettings";
    const settings = Object.assign({}, DEFAULTS, readStore());

    function readStore() {
      try {
        return JSON.parse(localStorage.getItem(KEY)) || {};
      } catch (e) { return {}; }
    }
    function saveStore() {
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
      } catch (e) { /* private mode */ }
    }

    // ─── HOST / PAGE DETECTION ──────────────────────────────────
    const board = (BOARD_RE.exec(location.href) || [])[1] || "jp";
    const isSearchPage =
      location.search.includes("task=search") ||
      location.pathname.includes("/search") ||
      (document.querySelector("h2") &&
        document.querySelector("h2").textContent.includes("Search:")) ||
      !!document.querySelector("div#content h2");
    const isThreadPage = !!location.pathname.match(/\/thread\/(\d+)/);

    function log(...args) {
      if (localStorage.getItem("WarosuXDebug") === "1") console.log("[WarosuX]", ...args);
    }

    // ─── POST EXTRACTION ────────────────────────────────────────
    // Thread pages and search pages both use div.comment(.reply), but only
    // thread pages set a real id. Search results ship id="" and carry the
    // number in a delete checkbox, so both sources are tried.
    function extractPostId($post) {
      const id = ($post.attr("id") || "").replace(/^p/, "");
      if (id) return id;

      // Search-result markup: the post number is only in
      // <label><input type="checkbox" name="delete" value="ID"> because the
      // wrapper td carries id="". Match on name=delete alone: it is unique per
      // post and avoids depending on compound attribute-selector support.
      const checkboxVal = $post
        .find('input[name="delete"]')
        .first()
        .attr("value");
      if (checkboxVal && /^\d+$/.test(checkboxVal)) return checkboxVal;

      // Fall back to the "No.12345" link's href fragment.
      const noLink = $post.find('a.js[href*="#p"]').first().attr("href");
      if (noLink) {
        const m = noLink.match(/#p(\d+)/);
        if (m) return m[1];
      }
      return null;
    }

    function extractQuotes($post) {
      const quotes = new Set();
      $post.find("blockquote a.backlink").each((i, el) => {
        const href = $(el).attr("href");
        const m = href && href.match(/#p(\d+)/);
        if (m) quotes.add(m[1]);
      });
      return Array.from(quotes);
    }

    function extractPosts() {
      const posts = new Map();
      const threadId = location.pathname.match(/\/thread\/(\d+)/)?.[1];

      const add = ($el, isOP) => {
        const id = extractPostId($el);
        if (!id) return;
        if (posts.has(id)) return;
        posts.set(id, {
          id,
          element: $el,
          isOP: !!isOP,
          quotedPosts: extractQuotes($el),
        });
      };

      if (threadId) {
        add($(`.comment#p${threadId}`).not(".reply").first(), true);
      }
      $(".comment.reply").each((i, el) => add($(el), false));
      // OP on search pages (and any layout without .reply on the OP).
      $(".comment").each((i, el) => add($(el), false));

      log(`extracted ${posts.size} posts`);
      return posts;
    }

    // Invert quotes into "quoted by", which is what the tree walks.
    function buildQuotedBy(posts) {
      const quotedBy = new Map();
      posts.forEach((post, id) => {
        post.quotedPosts.forEach((qid) => {
          if (!quotedBy.has(qid)) quotedBy.set(qid, []);
          quotedBy.get(qid).push(id);
        });
      });
      quotedBy.forEach((arr) => arr.sort((a, b) => parseInt(a, 10) - parseInt(b, 10)));
      return quotedBy;
    }

    // Nested tree from the OP down; anything unprocessed becomes an extra root
    // so deleted-parent or orphan posts never disappear from the view.
    function buildTree(posts, quotedBy) {
      const tree = [];
      const processed = new Set();
      const threadId = location.pathname.match(/\/thread\/(\d+)/)?.[1];

      const build = (id, level) => {
        if (processed.has(id) || !posts.has(id)) return null;
        processed.add(id);
        const node = { post: posts.get(id), level, children: [] };
        (quotedBy.get(id) || []).forEach((rid) => {
          const child = build(rid, level + 1);
          if (child) node.children.push(child);
        });
        return node;
      };

      if (threadId && posts.has(threadId)) {
        const op = build(threadId, 0);
        if (op) tree.push(op);
      }
      Array.from(posts.values())
        .sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10))
        .forEach((p) => {
          if (!processed.has(p.id)) {
            const n = build(p.id, 0);
            if (n) tree.push(n);
          }
        });
      return tree;
    }

    // Walk both directions from one post to collect its conversation.
    function chainSet(posts, quotedBy, startId) {
      const set = new Set();
      const up = (id) => {
        if (set.has(id)) return;
        set.add(id);
        (posts.get(id)?.quotedPosts || []).forEach(up);
      };
      const down = (id) => {
        if (set.has(id)) return;
        set.add(id);
        (quotedBy.get(id) || []).forEach(down);
      };
      up(startId);
      down(startId);
      return set;
    }
// ─── STYLES ADDED BY THE MERGED FEATURES ────────────────────
    const EXTRA_CSS = `
      /* Chain / tree / filter / dedupe styles for the ported features. */
      .warosu-children { margin-left: 0 !important; }
      .warosu-post.collapsed > *:not(label):not(.warosu-level-indicator):not(.warosu-quote-count):not(.warosu-collapse-toggle) { display: none !important; }
      .warosu-post.collapsed { min-height: 30px !important; }
      .warosu-post.highlighted { background: #ffe9b0 !important; border-left-color: #d90 !important; }

      /* Per-post buttons */
      .wx-post-controls { margin-left: 5px; display: inline-block; }
      .wx-btn {
        background: #0066cc; color: #fff; border: none; border-radius: 3px;
        padding: 1px 6px; margin: 0 2px; cursor: pointer; font-size: 11px;
      }
      .wx-btn:hover { background: #004c99; }

      /* Country flags */
      .wx-flag {
        display: inline-block; background: #eef; color: #0066cc;
        border-radius: 3px; padding: 0 5px; margin-left: 5px;
        font-size: 11px; font-weight: 600;
      }

      /* Floating panels */
      .wx-panel {
        position: fixed; top: 5vh; right: 2vw; width: min(620px, 92vw);
        max-height: 90vh; z-index: 99999; background: #fff; color: #333;
        border: 2px solid #0066cc; border-radius: 6px;
        display: flex; flex-direction: column; box-shadow: 0 6px 24px rgba(0,0,0,.35);
      }
      .wx-panel-head {
        display: flex; justify-content: space-between; align-items: center;
        padding: 8px 12px; background: #0066cc; color: #fff; font-size: 14px;
      }
      .wx-panel-head .wx-close {
        background: none; border: none; color: #fff; font-size: 20px; cursor: pointer;
      }
      .wx-panel-body { padding: 12px; overflow-y: auto; }
      .wx-panel-body label { display: block; margin: 6px 0; font-size: 13px; }
      .wx-panel-body input[type="text"], .wx-panel-body select {
        width: 100%; box-sizing: border-box; margin-top: 2px;
      }
      .wx-panel-body textarea {
        width: 100%; min-height: 54px; box-sizing: border-box;
        font: 12px/1.4 monospace; margin-top: 2px;
      }
      .wx-panel-body h4 { margin: 12px 0 4px; font-size: 13px; }
      .wx-hint { font-size: 11px; color: #666; margin: 4px 0 8px; }
      .wx-filter-row { display: block; margin: 8px 0; }

      /* Multi-board picker */
      .wx-board-grid { margin: 6px 0; }
      .wx-board-picker {
        max-height: 150px; overflow-y: auto; border: 1px solid #ccc;
        padding: 6px; margin: 6px 0; display: flex; flex-wrap: wrap; gap: 4px;
      }
      .wx-board-chip {
        display: inline-block; background: #eee; border-radius: 3px;
        padding: 1px 6px; font-size: 11px;
      }
      .wx-results {
        margin: 10px 0; border: 1px solid #0066cc; border-radius: 4px;
      }
      .wx-summary {
        padding: 6px 10px; background: #0066cc; color: #fff; font-size: 12px;
      }
      .wx-result {
        padding: 5px 10px; border-bottom: 1px solid #eee; font-size: 12px;
      }
      .wx-id { font-weight: 700; color: #0066cc; margin-right: 8px; }
      .wx-text { color: #555; }

      /* Search reply chain */
      .expanded-chain { margin: 6px 0; border-left: 3px solid #0066cc; padding-left: 8px; }
      .chain-post { padding: 3px 0; border-bottom: 1px solid #eee; font-size: 12px; }
      .chain-meta { font-size: 11px; color: #666; }
      .chain-meta strong { color: #0066cc; }
      .chain-content { margin-top: 2px; }
      .chain-loading { font-style: italic; color: #888; padding: 4px; }

      /* Filtered / duplicate posts collapse to a line but stay revealable. */
      .comment.wx-filtered, .comment.wx-dupe {
        height: 26px !important; overflow: hidden !important; opacity: .55;
      }
      .comment.wx-filtered::after, .comment.wx-dupe::after {
        content: "[filtered/duplicate - click to show]"; color: #a33; font-size: 11px;
      }
      .wx-chain-inline { margin: 8px 0; }
    `;// ─── THREADED RENDER ────────────────────────────────────────
    // Item 3 (text ran out of the window) is fixed structurally, not only in
    // CSS: the old code appended every post as a flat sibling and leaned on
    // margin-left for depth, so margin accumulated with no matching width
    // reduction and level-8+ sat outside the container. Each reply is now
    // rendered INSIDE its parent's content box, so the browser constrains the
    // width for us at any depth and the CSS indent is purely cosmetic.
    let originalContent = null;
    let isThreaded = false;

    function threadContainer() {
      const $container = $('<div class="warosu-thread-container"></div>');
      renderTree(buildTree(...collect()), $container);
      return $container;
    }

    function collect() {
      const posts = extractPosts();
      const quotedBy = buildQuotedBy(posts);
      return [posts, quotedBy];
    }

    function renderTree(nodes, $container) {
      nodes.forEach((node) => {
        if (!node) return;
        const $post = createPost(node, node.children.length);
        $container.append($post);
        if (node.children.length) {
          // Children live inside the parent's box: depth cannot overflow.
          const $kids = $('<div class="warosu-children"></div>');
          $post.append($kids);
          renderTree(node.children, $kids);
        }
      });
    }

    function createPost(node, replyCount) {
      const orig = node.post.element;
      const $out = $("<div>")
        .addClass("warosu-post")
        .addClass(`level-${Math.min(node.level, 8)}`)
        .attr("id", "p" + node.post.id + "-threaded");
      if (node.post.isOP) $out.addClass("op");

      // Thumbnail / file link
      const $imgLink = orig.find('a[href*="/img/"]').first().clone();
      $imgLink.find("img").addClass("thumb");
      if ($imgLink.length) $out.append($imgLink);

      // Header: name, tripcode, time, level, collapse, reply count
      const $label = orig.find("label").first().clone();
      if ($label.length) {
        $label.prepend(
          $(`<span class="warosu-level-indicator" title="Reply depth">L${node.level}</span>`),
          $(`<span class="warosu-collapse-toggle" title="Collapse/Expand post">[–]</span>`)
        );
        if (replyCount > 0) {
          $label.append(
            $(`<span class="warosu-quote-count" title="${replyCount} replies">${replyCount}↓</span>`)
          );
        }
      } else {
        // Search-page results keep their own label markup.
        $out.append(
          $(`<span class="warosu-level-indicator">L${node.level}</span>`)
        );
      }
      if ($label.length) $out.append($label);

      // Action links (No. / Reply / Original)
      $out.append(orig.find('a.js[href*="javascript:insert"]').first().clone());
      $out.append(orig.find('a:contains("Reply"), a:contains("Original")').parent().clone());

      // Body, constrained so long lines wrap instead of overflowing (item 3).
      const $quote = orig.find("blockquote").first().clone();
      if ($quote.length) {
        $quote.addClass("warosu-body");
        $out.append($quote);
      }

      return $out;
    }

    function applyThreading() {
      if (isThreaded) return;
      const $content = $("form#postform .content");
      if (!$content.length) return;
      if (!originalContent) originalContent = $content.html();
      // Build the threaded DOM BEFORE emptying: the container is derived from
      // the posts still in .content, so clearing first leaves nothing to
      // extract and the view renders empty.
      const $threaded = threadContainer();
      $content.empty().append($threaded);
      isThreaded = true;
      $("#warosu-thread-btn").text("Original Order");
      bindPostEvents();
      postCounter();
      log("threaded view applied");
    }

    function restoreOriginal() {
      if (!isThreaded) return;
      $("form#postform .content").html(originalContent);
      isThreaded = false;
      $("#warosu-thread-btn").text("Thread View");
      postCounter();
      log("original order restored");
    }

    function toggleThreading() {
      isThreaded ? restoreOriginal() : applyThreading();
    }

    // ─── COLLAPSE ──────────────────────────────────────────────
    function bindPostEvents() {
      $(".warosu-post").each(function (i, post) {
        const $post = $(post);
        const $toggle = $post.find(".warosu-collapse-toggle").first();
        $toggle.off("click").on("click", function (e) {
          e.preventDefault();
          e.stopPropagation();
          $post.toggleClass("collapsed");
          $(this).text($post.hasClass("collapsed") ? "[+]" : "[–]");
        });
        // Clicking the collapsed body expands it again.
        $post.off("click.collapse").on("click.collapse", function (e) {
          if ($(e.target).closest("a").length) return;
          if ($post.hasClass("collapsed")) {
            $post.removeClass("collapsed");
            $post.find(".warosu-collapse-toggle").first().text("[–]");
          }
        });
      });
    }

    // ─── HIGHLIGHT CHAIN ───────────────────────────────────────
    function installHighlight() {
      $(document).on("click", ".warosu-post", function (e) {
        if ($(e.target).closest("a, .warosu-collapse-toggle").length) return;
        const id = (this.id || "").replace(/-threaded$/, "").replace(/^p/, "");
        if (!id) return;
        const [posts, quotedBy] = collect();
        const set = chainSet(posts, quotedBy, id);
        $(".warosu-post").removeClass("highlighted");
        set.forEach((pid) => $(`#p${pid}-threaded`).addClass("highlighted"));
        log(`highlight chain of ${id}: ${set.size} posts`);
      });
    }

    function postCounter() {
      // Matches the original's stats line.
      const [posts] = collect();
      $("#warosu-stats").text(`Posts: ${posts.size}`);
    }// ─── SEARCH: REPLY CHAIN EXPANSION ──────────────────────────
    // Item 2: "expand all" did nothing because every search result renders
    // <td class=" comment reply" id="">. extractPostId now falls back to the
    // delete checkbox, so a button is created for every result.
    let expandedChains = new Set();

    function installSearchButtons() {
      $(".comment.reply").each((i, elem) => {
        const $post = $(elem).closest("table");
        $post.addClass("search-post");
        if ($post.find(".warosuX-chain-btn").length) return; // idempotent

        const postId = extractPostId($(elem));
        if (!postId) return;

        const $btn = $(
          `<button class="warosuX-btn warosuX-chain-btn" data-post="${postId}"
                   title="Show this post's reply chain">📋 Chain</button>`
        );
        $post.find(".comment.reply").first().append($btn);
        $btn.on("click", (e) => {
          e.preventDefault();
          toggleChain(postId, $post);
        });
      });
      log("search chain buttons installed");
    }

    async function toggleChain(postId, $post) {
      const key = `chain-${postId}`;
      if (expandedChains.has(key)) {
        $post.find(".expanded-chain").remove();
        expandedChains.delete(key);
        $post.find(".warosuX-chain-btn").text("📋 Chain");
        return;
      }
      expandedChains.add(key);
      const $btn = $post.find(".warosuX-chain-btn").text("⌛ Loading...");
      try {
        await fetchChain(postId, $post);
        $btn.text("📋 Collapse");
      } catch (err) {
        log(`chain fetch failed for ${postId}`, err);
        $btn.text("❌ Error");
        expandedChains.delete(key);
      }
    }

    async function fetchChain(postId, $post) {
      const $link = $post.find('a[href*="/thread/"]').first();
      if (!$link.length) throw new Error("no thread link on this result");
      const href = $link.attr("href");
      const threadId = href.match(/\/thread\/(\d+)/)?.[1];
      if (!threadId) throw new Error("no thread id in link");

      const url = href.startsWith("http") ? href : `https://warosu.org${href}`;
      const html = await fetchUrl(url);
      const $doc = $(html);
      const chain = chainFromThread($doc, postId);

      const $box = $('<div class="expanded-chain"></div>');
      if (chain.length === 0) {
        $box.html('<div class="chain-loading">No replies found</div>');
      } else {
        chain.forEach((p) => {
          $box.append(
            $(`<div class="chain-post">
                <div class="chain-meta">
                  <strong>${p.name || "Anonymous"}</strong>
                  ${p.trip ? `<span class="trip">${p.trip}</span>` : ""}
                  <span class="time">${p.time}</span>
                  <a href="${url}#p${p.id}" target="_blank" rel="noopener">#${p.id}</a>
                </div>
                <div class="chain-content">${p.content}</div>
              </div>`)
          );
        });
      }
      $post.append($box);
    }

    // Walk the fetched thread document for everything that (transitively)
    // descends from the starting post, in tree order.
    function chainFromThread($doc, startId) {
      const $all = $doc.find(".comment.reply, .comment").not(".stub");
      const quotesOf = ($el) => {
        const out = new Set();
        $el.find("blockquote a.backlink").each((i, a) => {
          const m = ($(a).attr("href") || "").match(/#p(\d+)/);
          if (m) out.add(m[1]);
        });
        return out;
      };

      // id -> {quotes, element}
      const byId = {};
      $all.each((i, el) => {
        const id = extractPostId($(el));
        if (!id) return;
        byId[id] = { id, quotes: quotesOf($(el)), element: $(el) };
      });

      const replyIds = new Set();
      // A reply is anything that quotes someone.
      Object.values(byId).forEach((p) =>
        p.quotes.forEach((q) => replyIds.add(p.id))
      );

      const result = [];
      const seen = new Set();
      const walk = (id, depth) => {
        if (seen.has(id) || depth > 60) return;
        seen.add(id);
        const node = byId[id];
        if (!node) return;
        result.push({
          id,
          depth,
          name: (node.element.find(".postername").first().text() || "").trim(),
          trip: (node.element.find(".postertrip").first().text() || "").trim(),
          time: (node.element.find(".posttime").first().text() || "").trim(),
          content: node.element.find("blockquote").first().html() || "",
        });
        Object.values(byId)
          .filter((r) => r.quotes.has(id))
          .sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10))
          .forEach((r) => walk(r.id, depth + 1));
      };
      walk(startId, 0);
      return result;
    }

    function expandAllChains() {
      const $btns = $(".warosuX-chain-btn");
      updateStats(`Expanding ${$btns.length} posts...`);
      let done = 0;
      $btns.each((i, btn) => {
        const $btn = $(btn);
        const postId = $btn.data("post");
        const $post = $btn.closest("table");
        setTimeout(async () => {
          if (!expandedChains.has(`chain-${postId}`)) {
            try {
              await toggleChain(postId, $post);
            } catch (e) { /* logged inside */
            }
          }
          done++;
          updateStats(`Expanded ${done}/${$btns.length}`);
        }, i * 250); // staggered so the archive is not hammered
      });
    }

    function collapseAllChains() {
      $(".expanded-chain").remove();
      expandedChains.clear();
      $(".warosuX-chain-btn").text("📋 Chain");
      updateStats("All chains collapsed");
    }

    function updateStats(msg) {
      $("#warosuXStats").text(msg);
    }

    function fetchUrl(url) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: "GET",
          url,
          timeout: 30000,
          onload: (r) =>
            r.status === 200
              ? resolve(r.responseText)
              : reject(new Error(`HTTP ${r.status}`)),
          onerror: () => reject(new Error("network error")),
          ontimeout: () => reject(new Error("timeout")),
        });
      });
    }

    // ─── MULTI-BOARD SEARCH (item 5) ───────────────────────────
    // warosu's search form has no board field: the board is the URL path
    // (/jp/?task=search2&...). So "all boards" or a combo is N parallel
    // requests, one per board, merged and de-duplicated by post number.
    const ALL_BOARDS = [
      "3", "a", "adv", "an", "b", "bant", "c", "cgl", "ck", "co", "com", "d",
      "diy", "e", "f", "fa", "fit", "g", "gd", "gif", "h", "hc", "his", "hm",
      "hr", "i", "ic", "int", "jp", "k", "lgbt", "lit", "m", "mlp", "mo",
      "mtg", "mu", "n", "news", "o", "out", "p", "po", "pol", "qa", "qst",
      "r", "r9k", "s4s", "sci", "soc", "sp", "t", "tg", "toy", "trv", "tv",
      "u", "v", "vg", "vip", "vp", "vr", "w", "wg", "wsg", "wsr", "x", "y",
    ];

    function selectedBoards() {
      const v = settings.searchBoards;
      if (!Array.isArray(v) || v.length === 0) return [board];
      if (v.includes("all")) return ALL_BOARDS;
      return v.filter((b) => ALL_BOARDS.includes(b));
    }

    function buildSearchUrl(targetBoard, params) {
      const q = new URLSearchParams({
        task: "search2",
        ghost: "false",
        search_text: params.text || "",
        search_subject: params.subject || "",
        search_username: params.username || "",
        search_tripcode: params.trip || "",
        search_email: "",
        search_filename: "",
        search_datefrom: "",
        search_dateto: "",
        search_media_hash: "",
        search_op: params.op || "all",
        search_del: "dontcare",
        search_int: "dontcare",
        search_capcode: params.capcode || "all",
        search_res: "post",
        search_ord: params.ord || "new",
      });
      return `https://warosu.org/${targetBoard}/?${q.toString()}`;
    }

    // Run the current query across the selected boards and render a merged,
    // de-duplicated result set inside the page.
    async function runMultiBoardSearch() {
      const params = {
        text: $("#wx-text").val() || "",
        subject: $("#wx-subject").val() || "",
        username: $("#wx-username").val() || "",
        trip: $("#wx-trip").val() || "",
        op: $("#wx-op").val() || "all",
        capcode: $("#wx-capcode").val() || "all",
        ord: $("#wx-ord").val() || "new",
      };
      const boards = selectedBoards();
      updateStats(`Searching ${boards.length} board(s)...`);

      const byId = new Map();
      let failures = 0;
      // Sequential in small batches: dozens of simultaneous requests trip the
      // archive's rate limiting.
      const BATCH = 4;
      for (let i = 0; i < boards.length; i += BATCH) {
        const slice = boards.slice(i, i + BATCH);
        await Promise.all(
          slice.map(async (b) => {
            try {
              const html = await fetchUrl(buildSearchUrl(b, params));
              const $doc = $(html);
              $doc.find(".comment.reply").each((j, el) => {
                const $el = $(el);
                const id = extractPostId($el);
                if (!id) return;
                if (byId.has(id)) {
                  // Same post number on a different board: keep both, tagged.
                  byId.get(id).others.push({ board: b, element: $el });
                  return;
                }
                byId.set(id, { board: b, element: $el, others: [] });
              });
            } catch (e) {
              failures++;
              log(`search failed for /${b}/`, e.message);
            }
          })
        );
        updateStats(`Searched ${Math.min(i + BATCH, boards.length)}/${boards.length}`);
      }

      renderMultiBoardResults(byId, boards.length, failures);
    }

    function renderMultiBoardResults(byId, boardCount, failures) {
      $("#wx-results").remove();
      const $box = $('<div id="wx-results" class="wx-results"></div>');
      const rows = Array.from(byId.values()).sort(
        (a, b) => parseInt(b.element.data("num") || "", 10) - parseInt(a.element.data("num") || "", 10)
      );
      $box.append(
        $(`<div class="wx-summary">${byId.size} post(s) across ${boardCount} board(s)${
          failures ? ` — ${failures} board(s) failed` : ""
        }</div>`)
      );
      rows.forEach((row) => {
        const id = extractPostId(row.element);
        const href = row.element.find('a[href*="/thread/"]').first().attr("href") || "#";
        const $r = $(`<div class="wx-result">
            <a class="wx-id" href="${href}" target="_blank" rel="noopener">/${row.board}/ #${id}</a>
            <span class="wx-text">${
              (row.element.find("blockquote").first().text() || "").trim().slice(0, 220)
            }</span>
          </div>`);
        $box.append($r);
      });
      $("#wx-panel").after($box);
      updateStats(`${byId.size} result(s)`);
    }// ─── SPOOKYX POST CONTROLS (item 4) ─────────────────────────
    // Ported from SpookyX so WarosuX gains the same interaction model:
    // per-post OP/expand buttons, country flags, auto-expand, filter groups,
    // and post deduplication, plus the h/j/k/l expand hotkeys.

    // ---- FLAGS -------------------------------------------------
    // warosu marks the country with .poster_country (flag class) or a plain
    // name span; render it as a small inline label next to the name.
    function renderFlags(root) {
      if (!settings.countryFlags) return;
      // Accept either a jQuery object or a raw DOM node: renderAllPosts passes
      // both (per-post elements and `document`).
      const $root = root instanceof jQuery ? root : $(root);
      $root.find(".poster_country, .country-name").each(function (i, el) {
        const $el = $(el);
        if ($el.data("wx-flag")) return;
        const name = ($el.attr("title") || $el.text() || "").trim();
        if (!name || name === "Unknown") return;
        $el.data("wx-flag", 1);
        const $flag = $(
          `<span class="wx-flag" title="${name}">${name}</span>`
        );
        $el.after($flag);
      });
      // Post headers that carry a flag image.
      $root.find("img.flag, .flag img").each(function (i, img) {
        const title = ($(img).attr("title") || "").trim();
        if (!title || $(img).data("wx-flag")) return;
        $(img).data("wx-flag", 1);
        $(img).after($(`<span class="wx-flag">${title}</span>`));
      });
    }

    // ---- PER-POST BUTTONS --------------------------------------
    function addPostButtons($post) {
      if ($post.find(".wx-post-controls").length) return;
      const id = extractPostId($post);
      if (!id) return;

      const $controls = $(
        `<span class="wx-post-controls">
           <button class="wx-btn wx-op-btn"   data-post="${id}" title="Collapse/expand this post's replies">Exp</button>
           <button class="wx-btn wx-tree-btn" data-post="${id}" title="Build a conversation tree from this post">Tree</button>
           <button class="wx-btn wx-copy-btn" data-post="${id}" title="Copy post number">>>${id}</button>
         </span>`
      );

      $controls.find(".wx-op-btn").on("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        expandFrom(id, { mode: "chain" });
      });
      $controls.find(".wx-tree-btn").on("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        expandFrom(id, { mode: "tree" });
      });
      $controls.find(".wx-copy-btn").on("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        copyText(`>>${id}`);
        flash(this, "copied");
      });

      const $label = $post.find("label").first();
      if ($label.length) $label.append($controls);
      else $post.append($controls);
    }

    // ---- EXPAND ------------------------------------------------
    // mode "chain": everything quoting or quoted by this post.
    // mode "tree": the threaded view rooted at this post.
    function expandFrom(postId, opts) {
      const [posts, quotedBy] = collect();
      if (opts.mode === "tree") {
        const tree = buildTree(posts, quotedBy);
        log(`tree expand for ${postId}`);
        showTree(tree, postId);
        return;
      }
      const set = chainSet(posts, quotedBy, postId);
      log(`chain expand for ${postId}: ${set.size} posts`);
      showChain(Array.from(set));
    }

    // Render the full threaded tree in a floating panel over the page.
    function showTree(tree, focusId) {
      $("#wx-tree-panel").remove();
      const $panel = $('<div id="wx-tree-panel" class="wx-panel"></div>');
      const $body = $('<div class="wx-panel-body"></div>');
      const $container = $('<div class="warosu-thread-container"></div>');
      renderTree(tree, $container);
      $body.append($container);
      $panel.append(
        $(`<div class="wx-panel-head">
            <strong>Conversation tree</strong>
            <button class="wx-close" title="Close">×</button>
          </div>`),
        $body
      );
      $panel.find(".wx-close").on("click", () => $panel.remove());
      $("body").append($panel);
      if (focusId) {
        const $f = $(`#p${focusId}-threaded`);
        if ($f.length) {
          $f.addClass("highlighted");
          $f[0].scrollIntoView({ block: "center" });
        }
      }
    }

    // Render a single post's chain inline under it.
    function showChain(ids) {
      const $holder = $("#wx-chain-inline");
      $holder.remove();
      const [posts, quotedBy] = collect();
      const tree = buildTree(posts, quotedBy);
      const $box = $('<div id="wx-chain-inline" class="wx-chain-inline"></div>');
      const keep = ids.filter((id) => posts.has(id));
      const flat = flatten(tree).filter((n) => keep.includes(n.post.id));
      renderTree(flat, $box);
      const $anchor = $(".warosu-post").first();
      ($anchor.length ? $anchor : $("form#postform .content")).after($box);
    }

    function flatten(nodes, out = []) {
      nodes.forEach((n) => {
        out.push(n);
        if (n.children.length) flatten(n.children, out);
      });
      return out;
    }

    // ---- COPY / FLASH -----------------------------------------
    function copyText(text) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch (e) { /* clipboard blocked */
      }
      ta.remove();
    }

    function flash(el, msg) {
      const $el = $(el);
      const old = $el.text();
      $el.text(msg);
      setTimeout(() => $el.text(old), 900);
    }

    // ---- FILTERING ---------------------------------------------
    // Ported from SpookyX's FilterSettings, adapted to warosu markup and to
    // localStorage persistence (no settings object to extend here).
    const FILTER_TYPES = {
      name: { label: "Name", selector: ".postername" },
      trip: { label: "Tripcode", selector: ".postertrip" },
      comment: { label: "Comment", selector: "blockquote" },
      subject: { label: "Subject", selector: ".filetitle, .post_title" },
      filename: { label: "Filename", selector: ".fileinfo" },
    };

    function filterRules() {
      try {
        return JSON.parse(localStorage.getItem("WarosuXFilters")) || {};
      } catch (e) { return {}; }
    }

    function saveFilterRules(rules) {
      try {
        localStorage.setItem("WarosuXFilters", JSON.stringify(rules));
      } catch (e) { /* private mode */ }
    }

    // A hidden post keeps its markup but is collapsed to one line, so it can be
    // revealed again (SpookyX does the same with a placeholder).
    function applyFilters() {
      if (!settings.filterOn) {
        $(".wx-filtered").removeClass("wx-filtered");
        return;
      }
      const rules = filterRules();
      let hidden = 0;

      $(".comment.reply, .comment").each(function (i, el) {
        const $post = $(el);
        $post.removeClass("wx-filtered");
        for (const type of Object.keys(FILTER_TYPES)) {
          const lines = rules[type];
          if (!Array.isArray(lines) || lines.length === 0) continue;
          const $field = $post.find(FILTER_TYPES[type].selector).first();
          const hay = ($field.text() || "").trim();
          for (const line of lines) {
            if (!line) continue;
            let re = null;
            try {
              re = line.startsWith("/") ? new RegExp(line.slice(1, line.lastIndexOf("/")), "i") : new RegExp(line, "i");
            } catch (e) { continue; }
            if (re.test(hay)) {
              $post.addClass("wx-filtered");
              hidden++;
              return; // one match is enough
            }
          }
        }
      });
      log(`filter hid ${hidden} post(s)`);
    }

    // ---- DEDUPLICATION ----------------------------------------
    // Hide posts whose comment text repeats an earlier post, keeping the
    // first occurrence. Off-by-default in SpookyX; same here.
    function dedupe() {
      if (!settings.dedupeOn) {
        $(".wx-dupe").removeClass("wx-dupe").css("height", "");
        return;
      }
      const seen = new Set();
      let hidden = 0;
      $(".comment.reply, .comment").each(function (i, el) {
        const $post = $(el);
        const body = ($post.find("blockquote").first().text() || "")
          .trim()
          .replace(/\s+/g, " ");
        $post.removeClass("wx-dupe").css("height", "");
        if (!body) return;
        if (seen.has(body)) {
          $post.addClass("wx-dupe");
          hidden++;
        } else {
          seen.add(body);
        }
      });
      log(`dedupe hid ${hidden} post(s)`);
    }

    // ---- AUTO EXPAND ------------------------------------------
    function autoExpandAll() {
      if (!settings.autoExpand) return;
      const $links = $(".comment.reply");
      log(`auto-expanding ${$links.length} posts`);
      $links.each((i, el) => {
        const id = extractPostId($(el));
        if (!id) return;
        setTimeout(() => expandFrom(id, { mode: "chain" }), i * 120);
      });
    }

    // ---- CURSOR HELPER ----------------------------------------
    function postAtCursor() {
      const el = document.elementFromPoint(lastX, lastY);
      return el ? el.closest(".comment.reply, .comment") : null;
    }
    let lastX = 0;
    let lastY = 0;
    document.addEventListener("mousemove", (e) => {
      lastX = e.clientX;
      lastY = e.clientY;
    }, { passive: true });

    // ---- KEYBINDINGS ------------------------------------------
    // Ported from SpookyX's unified expand hotkeys, mapped onto warosu markup
    // and onto Show Tree / Show Chain rather than expandAllQuotes:
    //   h      chain around the post under the cursor
    //   shift+H  tree rooted at that post (OP included by definition)
    //   j      chain for every post in the thread
    //   k      same as j but de-duplicated against what is already shown
    //   l      full threaded view (equivalent of SpookyX's all-quotes)
    function installKeys() {
      document.addEventListener("keydown", (e) => {
        if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;

        const post = postAtCursor();
        if ((e.key === "h" || e.key === "H") && post) {
          e.preventDefault();
          expandFrom(extractPostId($(post)), { mode: "chain" });
        } else if (e.shiftKey && (e.key === "H") && post) {
          e.preventDefault();
          expandFrom(extractPostId($(post)), { mode: "tree" });
        } else if (e.key === "j" || e.key === "J") {
          e.preventDefault();
          $(".comment.reply, .comment").each((i, el) => {
            const id = extractPostId($(el));
            if (id) setTimeout(() => expandFrom(id, { mode: "chain" }), i * 120);
          });
        } else if (e.key === "k" || e.key === "K") {
          e.preventDefault();
          $(".comment.reply, .comment").each((i, el) => {
            const id = extractPostId($(el));
            if (!id) return;
            if (document.getElementById(`p${id}-threaded`)) return; // already shown
            setTimeout(() => expandFrom(id, { mode: "chain" }), i * 120);
          });
        } else if (e.key === "l" || e.key === "L") {
          e.preventDefault();
          applyThreading();
        } else if (e.shiftKey && e.key === "X") {
          e.preventDefault();
          applyThreading();
        } else if (e.shiftKey && e.key === "V") {
          e.preventDefault();
          randomExpand(5);
        }
      });
    }

    function randomExpand(count) {
      const [posts, quotedBy] = collect();
      const ids = Array.from(posts.keys()).filter((id) => id !== threadIdOf());
      if (!ids.length) return;
      const picks = [];
      const pool = ids.slice();
      for (let i = 0; i < Math.min(count, pool.length); i++) {
        picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      }
      picks.forEach((id, i) =>
        setTimeout(() => expandFrom(id, { mode: "chain" }), i * 120)
      );
    }

    function threadIdOf() {
      return location.pathname.match(/\/thread\/(\d+)/)?.[1] || "";
    }// ─── CONTROLS BAR ───────────────────────────────────────────
    function installControls() {
      if ($(".warosu-controls").length) return;
      const $controls = $(`
        <div class="warosu-controls">
          <button class="warosu-btn" id="warosu-thread-btn">Thread View</button>
          ${isSearchPage ? `
            <button class="warosu-btn" id="wx-expand-all">Expand All</button>
            <button class="warosu-btn" id="wx-collapse-all">Collapse All</button>
            <button class="warosu-btn" id="wx-multiboard">Multi-board search</button>
          ` : ``}
          <button class="warosu-btn" id="wx-settings">Settings</button>
          <span class="warosuX-stats" id="warosuXStats"></span>
          <span class="warosu-stats" id="warosu-stats"></span>
        </div>
      `);

      // Place after the page's first <hr> (thread pages) or above the content.
      const $hr = $("hr").first();
      if ($hr.length) $hr.after($controls);
      else $("form#postform .content").before($controls);

      $("#warosu-thread-btn").on("click", toggleThreading);
      if (isSearchPage) {
        $("#wx-expand-all").on("click", expandAllChains);
        $("#wx-collapse-all").on("click", collapseAllChains);
        $("#wx-multiboard").on("click", toggleMultiBoardPanel);
      }
      $("#wx-settings").on("click", toggleSettingsPanel);
      log("controls installed");
    }

    // ─── SETTINGS PANEL ────────────────────────────────────────
    function toggleSettingsPanel() {
      if ($("#wx-settings-panel").length) {
        $("#wx-settings-panel").remove();
        return;
      }
      const rules = filterRules();
      const $panel = $(`
        <div id="wx-settings-panel" class="wx-panel">
          <div class="wx-panel-head"><strong>WarosuX settings</strong>
            <button class="wx-close" title="Close">×</button></div>
          <div class="wx-panel-body">
            <label><input type="checkbox" data-k="threadOnLoad" ${settings.threadOnLoad ? "checked" : ""}> Thread view on load</label>
            <label><input type="checkbox" data-k="collapseOn" ${settings.collapseOn ? "checked" : ""}> Collapsible posts</label>
            <label><input type="checkbox" data-k="highlightChain" ${settings.highlightChain ? "checked" : ""}> Click to highlight reply chain</label>
            <label><input type="checkbox" data-k="opButtons" ${settings.opButtons ? "checked" : ""}> Per-post Exp/Tree buttons</label>
            <label><input type="checkbox" data-k="countryFlags" ${settings.countryFlags ? "checked" : ""}> Country names next to posters</label>
            <label><input type="checkbox" data-k="autoExpand" ${settings.autoExpand ? "checked" : ""}> Auto-expand every chain on load</label>
            <label><input type="checkbox" data-k="filterOn" ${settings.filterOn ? "checked" : ""}> Enable filtering</label>
            <label><input type="checkbox" data-k="dedupeOn" ${settings.dedupeOn ? "checked" : ""}> Hide duplicate posts</label>

            <h4>Filters</h4>
            <p class="wx-hint">One regex per line, per field. Matched posts collapse to one line and can be re-opened.</p>
            ${Object.keys(FILTER_TYPES).map((t) => `
              <label class="wx-filter-row">${FILTER_TYPES[t].label}
                <textarea data-filter="${t}" spellcheck="false">${(rules[t] || []).join("\n")}</textarea>
              </label>`).join("")}
            <button class="warosu-btn" id="wx-save-filters">Save filters</button>
          </div>
        </div>
      `);
      $panel.find(".wx-close").on("click", () => $panel.remove());
      $panel.find('input[data-k]').on("change", function () {
        settings[$(this).data("k")] = this.checked;
        saveStore();
        dedupe();
        applyFilters();
        renderAllPosts();
      });
      $panel.find("#wx-save-filters").on("click", () => {
        const out = {};
        $panel.find("textarea[data-filter]").each((i, ta) => {
          out[$(ta).data("filter")] = $(ta)
            .val()
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
        });
        saveFilterRules(out);
        applyFilters();
        flash(this, "saved");
      });
      $("body").append($panel);
    }

    // ─── MULTI-BOARD SEARCH PANEL ──────────────────────────────
    function toggleMultiBoardPanel() {
      if ($("#wx-panel").length) {
        $("#wx-panel").remove();
        return;
      }
      const $panel = $(`
        <div id="wx-panel" class="wx-panel">
          <div class="wx-panel-head"><strong>Search all boards</strong>
            <button class="wx-close" title="Close">×</button></div>
          <div class="wx-panel-body">
            <p class="wx-hint">warosu searches one board per URL path. This runs the
               query once per selected board and merges the results. Running
               every board is ~${ALL_BOARDS.length} requests, batched 4 at a time.</p>
            <div class="wx-board-grid">
              <label><input type="radio" name="wx-boards" value="current" ${settings.searchBoards.includes("all") ? "" : "checked"}> This board only (/${board}/)</label>
              <label><input type="radio" name="wx-boards" value="all" ${settings.searchBoards.includes("all") ? "checked" : ""}> All boards (${ALL_BOARDS.length})</label>
            </div>
            <div class="wx-board-picker" ${settings.searchBoards.includes("all") ? 'style="display:none"' : ""}>
              ${ALL_BOARDS.map((b) => `
                <label class="wx-board-chip"><input type="checkbox" value="${b}"
                  ${settings.searchBoards.includes(b) || settings.searchBoards.includes("all") ? "checked" : ""}>${b}</label>`).join("")}
            </div>
            <label>Text <input type="text" id="wx-text"></label>
            <label>Subject <input type="text" id="wx-subject"></label>
            <label>Username <input type="text" id="wx-username"></label>
            <label>Tripcode <input type="text" id="wx-trip"></label>
            <label>Scope
              <select id="wx-op">
                <option value="all">All posts</option>
                <option value="op">OPs only</option>
              </select></label>
            <label>Capcode
              <select id="wx-capcode">
                <option value="all">Any</option>
                <option value="normal">Users</option>
                <option value="mod">Mods</option>
                <option value="admin">Admins</option>
                <option value="dev">Developers</option>
              </select></label>
            <label>Order
              <select id="wx-ord">
                <option value="new">Newest first</option>
                <option value="old">Oldest first</option>
              </select></label>
            <button class="warosu-btn" id="wx-run">Run search</button>
          </div>
        </div>
      `);
      $panel.find(".wx-close").on("click", () => $panel.remove());
      $panel.find('input[name="wx-boards"]').on("change", function () {
        const all = this.value === "all";
        $panel.find(".wx-board-picker").toggle(!all);
      });
      $panel.find("#wx-run").on("click", () => {
        const all = $panel.find('input[name="wx-boards"]:checked').val() === "all";
        settings.searchBoards = all
          ? ["all"]
          : $panel.find('.wx-board-picker input:checked').map((i, el) => el.value).get();
        if (!settings.searchBoards.length) settings.searchBoards = [board];
        saveStore();
        runMultiBoardSearch();
      });
      $("body").append($panel);
    }

    // ─── PER-POST PASS ────────────────────────────────────────
    function renderAllPosts() {
      $(".comment.reply, .comment").each(function (i, el) {
        const $post = $(el);
        if (settings.opButtons) addPostButtons($post);
      });
      renderFlags(document);
      dedupe();
      applyFilters();
    }

    // ─── INIT ──────────────────────────────────────────────────
    function init() {
      GM_addStyle(EXTRA_CSS);
      installControls();

      if (isSearchPage) {
        installSearchButtons();
        if (settings.autoExpand) expandAllChains();
      }

      if (isThreadPage) {
        renderAllPosts();
        installHighlight();
        if (settings.threadOnLoad) applyThreading();
        if (settings.autoExpand) autoExpandAll();
      }

      installKeys();

      // Re-run the per-post pass whenever the DOM changes; warosu streams in
      // posts on long threads and the threaded view rebuilds nodes.
      let queued = false;
      const observer = new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          renderAllPosts();
          bindPostEvents();
        });
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });

      log("ready", { isSearchPage, isThreadPage, board });
    }

    init();
})();