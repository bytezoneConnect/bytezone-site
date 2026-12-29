(() => {
  "use strict";

  function initializeWebsiteAnalytics() {
    const consentKey = "bzc.website-analytics-consent-v2";
    const visitorKey = "bzc.website-analytics-visitor";
    const sessionKey = "bzc.website-analytics-session";
    const pagePath = window.location.pathname;
    const trackingEnabled = window.location.protocol !== "file:" && window.location.port !== "5500";
    if (
      /^\/(?:admin-analytics(?:\.html)?|ops|operations(?:\.html)?|api)(?:\/|$)/i.test(pagePath)
    ) return;

    const navLinks = document.getElementById("navLinks");
    if (!navLinks) return;

    const preferencesButton = document.createElement("button");
    preferencesButton.className = "theme-toggle website-analytics-preferences";
    preferencesButton.type = "button";
    preferencesButton.innerHTML = '<i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Privacy settings';
    preferencesButton.setAttribute("aria-controls", "websiteAnalyticsConsent");
    preferencesButton.setAttribute("aria-expanded", "false");
    const preferencesItem = document.createElement("li");
    preferencesItem.appendChild(preferencesButton);
    navLinks.appendChild(preferencesItem);

    const notice = document.createElement("section");
    notice.className = "website-analytics-consent";
    notice.id = "websiteAnalyticsConsent";
    notice.setAttribute("role", "region");
    notice.setAttribute("aria-label", "Website analytics privacy choices");
    notice.innerHTML =
      '<p>Allow anonymous page analytics and marketplace WhatsApp inquiry tracking to help improve ByteZoneConnect. Inquiry tracking records the product and its listed price, but not whether a sale was completed. Random first-party IDs are used; raw IP addresses, account details, and full referrer URLs are not stored.</p>' +
      '<div class="website-analytics-consent-actions">' +
        '<button type="button" data-choice="accept">Allow anonymous analytics and inquiries</button>' +
        '<button type="button" data-choice="decline">Decline</button>' +
      "</div>";
    document.body.appendChild(notice);

    let consent = null;
    let csrfToken = "";
    let queuedEvents = [];
    let sendTimer = null;
    let pageHideHandler = null;
    let trackingStarted = false;
    let visitorId = "";
    let sessionId = "";
    const privacySignal = navigator.globalPrivacyControl === true ||
      navigator.doNotTrack === "1" || window.doNotTrack === "1";
    if (privacySignal) {
      notice.querySelector("p").textContent = "Anonymous analytics is disabled because your browser privacy signal is active.";
      notice.querySelector(".website-analytics-consent-actions").remove();
      preferencesButton.hidden = true;
    }

    function readConsent() {
      try {
        return window.localStorage.getItem(consentKey);
      } catch (error) {
        console.warn("Website analytics consent could not be read; analytics remains disabled.", error);
        return null;
      }
    }

    function writeConsent(value) {
      try {
        window.localStorage.setItem(consentKey, value);
        return true;
      } catch (error) {
        console.warn("Website analytics consent could not be saved.", error);
        return false;
      }
    }

    function createId() {
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
      }
      if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
        throw new Error("Secure random IDs are not supported by this browser.");
      }
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
    }

    function getId(storage, key) {
      const saved = storage.getItem(key);
      if (saved && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved)) {
        return saved;
      }
      const id = createId();
      storage.setItem(key, id);
      return id;
    }

    function getDeviceCategory() {
      const agent = navigator.userAgent || "";
      if (/ipad|tablet|kindle|silk/i.test(agent)) return "tablet";
      if (navigator.userAgentData && navigator.userAgentData.mobile) return "mobile";
      if (window.matchMedia("(max-width: 767px)").matches) return "mobile";
      return "desktop";
    }

    function getReferrerHost() {
      if (!document.referrer) return "";
      try {
        return new URL(document.referrer).hostname;
      } catch {
        return "";
      }
    }

    function scheduleFlush(delay) {
      if (sendTimer !== null) window.clearTimeout(sendTimer);
      sendTimer = window.setTimeout(() => {
        sendTimer = null;
        void flush(false);
      }, delay);
    }

    function trackMarketInquiry(productId) {
      if (!trackingEnabled || consent !== "accepted" || privacySignal) return;
      if (!trackingStarted) void startTracking();
      if (!visitorId || !sessionId || typeof productId !== "string" || !/^[a-z0-9-]{1,64}$/.test(productId)) return;
      try {
        queuedEvents.push({
          type: "market_inquiry",
          eventId: createId(),
          visitorId,
          sessionId,
          path: pagePath,
          device: getDeviceCategory(),
          referrerHost: getReferrerHost(),
          productId,
        });
        if (csrfToken) {
          if (sendTimer !== null) window.clearTimeout(sendTimer);
          sendTimer = null;
          void flush(false);
        } else {
          scheduleFlush(0);
        }
      } catch (error) {
        console.warn("Marketplace inquiry analytics could not be queued.", error);
      }
    }

    async function getCsrfToken() {
      const response = await fetch("/api/csrf", { credentials: "include" });
      if (!response.ok) throw new Error("The website analytics service is unavailable.");
      const result = await response.json();
      if (typeof result.csrfToken !== "string" || !result.csrfToken) {
        throw new Error("The website analytics service did not provide request verification.");
      }
      csrfToken = result.csrfToken;
    }

    async function flush(keepalive) {
      if (!queuedEvents.length || consent !== "accepted" || !csrfToken) return;
      const events = queuedEvents.splice(0, 20);
      try {
        const response = await fetch("/api/analytics/events", {
          method: "POST",
          credentials: "include",
          keepalive: Boolean(keepalive),
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ events }),
        });
        if (!response.ok) throw new Error(`Analytics event collection failed (${response.status}).`);
        await response.json();
        if (queuedEvents.length) scheduleFlush(0);
      } catch (error) {
        if (consent === "accepted") {
          queuedEvents = events.concat(queuedEvents);
          if (sendTimer === null) scheduleFlush(30000);
        }
        console.warn("Anonymous website analytics could not be sent.", error);
      }
    }

    function stopTracking() {
      trackingStarted = false;
      if (sendTimer !== null) window.clearTimeout(sendTimer);
      sendTimer = null;
      if (pageHideHandler) window.removeEventListener("pagehide", pageHideHandler);
      pageHideHandler = null;
      queuedEvents = [];
      visitorId = "";
      sessionId = "";
      try {
        window.localStorage.removeItem(visitorKey);
        window.sessionStorage.removeItem(sessionKey);
      } catch (error) {
        console.warn("Website analytics IDs could not be cleared from browser storage.", error);
      }
    }

    async function startTracking() {
      if (!trackingEnabled || trackingStarted || consent !== "accepted" || privacySignal) return;
      trackingStarted = true;
      try {
        visitorId = getId(window.localStorage, visitorKey);
        sessionId = getId(window.sessionStorage, sessionKey);
        queuedEvents.push({
          type: "page_view",
          eventId: createId(),
          visitorId,
          sessionId,
          path: pagePath,
          device: getDeviceCategory(),
          referrerHost: getReferrerHost(),
        });
        await getCsrfToken();
        if (!trackingStarted || consent !== "accepted") return;
        scheduleFlush(queuedEvents.some((event) => event.type === "market_inquiry") ? 0 : 15000);
        pageHideHandler = () => {
          if (sendTimer !== null) window.clearTimeout(sendTimer);
          sendTimer = null;
          void flush(true);
        };
        window.addEventListener("pagehide", pageHideHandler);
      } catch (error) {
        trackingStarted = false;
        queuedEvents = [];
        visitorId = "";
        sessionId = "";
        console.warn("Anonymous website analytics could not be initialized.", error);
      }
    }

    function setConsent(choice) {
      consent = choice;
      writeConsent(choice);
      notice.hidden = true;
      preferencesButton.setAttribute("aria-expanded", "false");
      if (choice === "accepted" && !privacySignal) {
        void startTracking();
      } else {
        stopTracking();
      }
    }

    preferencesButton.addEventListener("click", () => {
      notice.hidden = false;
      preferencesButton.setAttribute("aria-expanded", "true");
      navLinks.classList.remove("active");
    });
    notice.querySelectorAll("button[data-choice]").forEach((button) => {
      button.addEventListener("click", () => setConsent(button.dataset.choice === "accept" ? "accepted" : "declined"));
    });
    document.addEventListener("click", (event) => {
      const buyLink = event.target?.closest?.("[data-market-buy]");
      if (buyLink) trackMarketInquiry(buyLink.dataset.marketBuy);
    });

    consent = privacySignal ? "declined" : readConsent();
    if (consent === "accepted" && !privacySignal) {
      notice.hidden = true;
      void startTracking();
    } else {
      notice.hidden = consent === "declined" || privacySignal;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeWebsiteAnalytics, { once: true });
  } else {
    initializeWebsiteAnalytics();
  }
})();
