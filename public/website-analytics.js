(() => {
  "use strict";

  function initializeWebsiteAnalytics() {
    const consentKey = "bzc.website-analytics-consent";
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
      '<p>Allow anonymous page analytics to help improve ByteZoneConnect. It uses random first-party IDs and does not store raw IP addresses, account details, or full referrer URLs.</p>' +
      '<div class="website-analytics-consent-actions">' +
        '<button type="button" data-choice="accept">Allow anonymous analytics</button>' +
        '<button type="button" data-choice="decline">Decline</button>' +
      "</div>";
    document.body.appendChild(notice);

    let consent = null;
    let csrfToken = "";
    let queuedEvent = null;
    let sendTimer = null;
    let pageHideHandler = null;
    let trackingStarted = false;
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
      if (!queuedEvent || consent !== "accepted" || !csrfToken) return;
      const event = queuedEvent;
      queuedEvent = null;
      try {
        const response = await fetch("/api/analytics/events", {
          method: "POST",
          credentials: "include",
          keepalive: Boolean(keepalive),
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ events: [event] }),
        });
        if (!response.ok) throw new Error(`Analytics event collection failed (${response.status}).`);
        await response.json();
        sendTimer = null;
        if (pageHideHandler) window.removeEventListener("pagehide", pageHideHandler);
        pageHideHandler = null;
      } catch (error) {
        if (consent === "accepted" && !queuedEvent) {
          queuedEvent = event;
          sendTimer = window.setTimeout(() => { void flush(false); }, 30000);
        }
        console.warn("Anonymous page-view analytics could not be sent.", error);
      }
    }

    function stopTracking() {
      trackingStarted = false;
      if (sendTimer !== null) window.clearTimeout(sendTimer);
      sendTimer = null;
      if (pageHideHandler) window.removeEventListener("pagehide", pageHideHandler);
      pageHideHandler = null;
      queuedEvent = null;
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
        const visitorId = getId(window.localStorage, visitorKey);
        const sessionId = getId(window.sessionStorage, sessionKey);
        queuedEvent = {
          type: "page_view",
          eventId: createId(),
          visitorId,
          sessionId,
          path: pagePath,
          device: getDeviceCategory(),
          referrerHost: getReferrerHost(),
        };
        await getCsrfToken();
        if (!trackingStarted || consent !== "accepted") return;
        sendTimer = window.setTimeout(() => { void flush(false); }, 15000);
        pageHideHandler = () => {
          if (sendTimer !== null) window.clearTimeout(sendTimer);
          sendTimer = null;
          void flush(true);
        };
        window.addEventListener("pagehide", pageHideHandler, { once: true });
      } catch (error) {
        trackingStarted = false;
        queuedEvent = null;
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
