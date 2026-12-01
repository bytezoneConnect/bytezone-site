(function attachSeasonalManager(root, createManager) {
  const seasonalManager = createManager();
  if (typeof module === "object" && module.exports) module.exports = seasonalManager;
  if (root && root.document) {
    root.ByteZoneSeasonal = seasonalManager;
    const initialize = () => seasonalManager.init(root.document, root);
    if (root.document.readyState === "loading") {
      root.document.addEventListener("DOMContentLoaded", initialize, { once: true });
    } else {
      initialize();
    }
  }
})(typeof window === "undefined" ? null : window, function createSeasonalManager() {
  "use strict";

  const DISMISSAL_KEY = "bytezone-seasonal-announcement";
  const EVENT_CONFIG = [
    {
      id: "christmas",
      enabled: true,
      matches: date => date.getMonth() === 11 && date.getDate() >= 1 && date.getDate() <= 25,
      seasonYear: date => date.getFullYear(),
      heading: () => "Merry Christmas from ByteZoneConnect!",
      message: () => "Wishing you joy, peace and happiness.",
      effect: "snow",
      particleCount: 20,
      sparkleCount: 5,
      colors: { accent: "#d7f0dc", highlight: "#e8c879" },
    },
    {
      id: "new-year",
      enabled: true,
      matches: date => (date.getMonth() === 11 && date.getDate() >= 26) || (date.getMonth() === 0 && date.getDate() <= 5),
      seasonYear: getUpcomingNewYear,
      heading: year => `HAPPY NEW YEAR ${year}!`,
      message: () => "Thank you for being part of ByteZoneConnect.",
      effect: "confetti",
      particleCount: 16,
      sparkleCount: 7,
      colors: { accent: "#ffe8ad", highlight: "#f3d48f" },
      countdownOnDecember31: true,
    },
    {
      id: "valentines",
      enabled: false,
      matches: date => date.getMonth() === 1 && date.getDate() === 14,
      heading: () => "Happy Valentine's Day from ByteZoneConnect!",
      message: () => "Wishing you a day filled with kindness and connection.",
      effect: "confetti",
      particleCount: 12,
      sparkleCount: 5,
      colors: { accent: "#f7c5d0", highlight: "#ec8da5" },
    },
    {
      id: "easter",
      enabled: false,
      matches: () => false,
      heading: () => "Happy Easter from ByteZoneConnect!",
      message: () => "Wishing you a peaceful and joyful Easter.",
      effect: "confetti",
      particleCount: 12,
      sparkleCount: 5,
      colors: { accent: "#d6ead1", highlight: "#c5a5df" },
    },
    {
      id: "mothers-day",
      enabled: false,
      matches: () => false,
      heading: () => "Happy Mother's Day from ByteZoneConnect!",
      message: () => "Celebrating the care and strength of mothers.",
      effect: "confetti",
      particleCount: 12,
      sparkleCount: 5,
      colors: { accent: "#f7d8df", highlight: "#e7b77d" },
    },
    {
      id: "malawi-independence",
      enabled: false,
      matches: date => date.getMonth() === 6 && date.getDate() === 6,
      heading: () => "Happy Independence Day, Malawi!",
      message: () => "Celebrating Malawi from all of us at ByteZoneConnect.",
      effect: "confetti",
      particleCount: 12,
      sparkleCount: 5,
      colors: { accent: "#e5f1db", highlight: "#db594d" },
    },
    {
      id: "halloween",
      enabled: false,
      matches: date => date.getMonth() === 9 && date.getDate() === 31,
      heading: () => "Happy Halloween from ByteZoneConnect!",
      message: () => "Wishing you a fun and safe Halloween.",
      effect: "confetti",
      particleCount: 12,
      sparkleCount: 5,
      colors: { accent: "#ffd3a0", highlight: "#e58a42" },
    },
  ];

  function getUpcomingNewYear(date) {
    const alreadyInNewYearWindow = date.getMonth() === 0 && date.getDate() <= 5;
    return date.getFullYear() + (alreadyInNewYearWindow ? 0 : 1);
  }

  function getSeason(date = new Date(), preview = "") {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    if (preview === "normal") return null;
    const event = preview
      ? EVENT_CONFIG.find(item => item.enabled && item.id === preview)
      : EVENT_CONFIG.find(item => item.enabled && item.matches(date));
    if (!event) return null;

    const year = event.seasonYear ? event.seasonYear(date) : date.getFullYear();
    return {
      id: event.id,
      key: `${event.id}-${year}`,
      year,
      themeClass: `seasonal-${event.id}`,
      effect: event.effect,
      particleCount: event.particleCount || 0,
      sparkleCount: event.sparkleCount || 0,
      showSanta: event.id === "christmas",
      heading: event.heading ? event.heading(year) : "",
      message: event.message ? event.message(year) : "",
      colors: event.colors,
      showCountdown: Boolean(!preview && event.countdownOnDecember31 && date.getMonth() === 11 && date.getDate() === 31),
    };
  }

  function getPreviewMode(location) {
    if (!location) return "";
    const isLocal = location.protocol === "file:"
      || ["localhost", "127.0.0.1", "::1", "[::1]"].includes(location.hostname);
    if (!isLocal) return "";
    const preview = new URLSearchParams(location.search || "").get("seasonalPreview");
    return ["christmas", "new-year", "normal"].includes(preview) ? preview : "";
  }

  function init(document, window) {
    if (!document || !document.body || !window) return null;

    const previewMode = getPreviewMode(window.location);
    let activeSeason = null;
    let effectsLayer = null;
    let announcement = null;
    let announcementTitle = null;
    let announcementMessage = null;
    let countdownLabel = null;
    let closeButton = null;
    let closeHandler = null;
    let countdownTimer = null;
    let dayTimer = null;
    let dismissedInMemory = "";
    let storageWarningLogged = false;
    let observedDate = new Date();
    let fireworkTimers = [];
    const motionPreference = typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false };

    function warnStorage(error) {
      if (storageWarningLogged) return;
      storageWarningLogged = true;
      console.warn("Seasonal announcement dismissal could not be stored.", error);
    }

    function wasDismissed(season) {
      if (previewMode) return false;
      if (dismissedInMemory === season.key) return true;
      try {
        return window.localStorage.getItem(DISMISSAL_KEY) === season.key;
      } catch (error) {
        warnStorage(error);
        return false;
      }
    }

    function saveDismissal(season) {
      dismissedInMemory = season.key;
      if (previewMode) return;
      try {
        window.localStorage.setItem(DISMISSAL_KEY, season.key);
      } catch (error) {
        warnStorage(error);
      }
    }

    function clearCountdown() {
      if (countdownTimer !== null) {
        window.clearInterval(countdownTimer);
        countdownTimer = null;
      }
    }

    function removeAnnouncement() {
      if (closeButton && closeHandler) closeButton.removeEventListener("click", closeHandler);
      if (announcement) announcement.remove();
      announcement = null;
      announcementTitle = null;
      announcementMessage = null;
      countdownLabel = null;
      closeButton = null;
      closeHandler = null;
      document.body.classList.remove("seasonal-banner-visible");
    }

    function updateCountdown() {
      if (!countdownLabel) return;
      const now = new Date();
      const target = new Date(getUpcomingNewYear(now), 0, 1);
      const secondsLeft = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
      const hours = String(Math.floor(secondsLeft / 3600)).padStart(2, "0");
      const minutes = String(Math.floor((secondsLeft % 3600) / 60)).padStart(2, "0");
      const seconds = String(secondsLeft % 60).padStart(2, "0");
      countdownLabel.textContent = `Midnight countdown · ${hours}:${minutes}:${seconds}`;
    }

    function startCountdown(season) {
      clearCountdown();
      if (!season.showCountdown || document.hidden || !countdownLabel) return;
      updateCountdown();
      countdownTimer = window.setInterval(updateCountdown, 1000);
    }

    function renderAnnouncement(season) {
      if (!season || wasDismissed(season)) {
        removeAnnouncement();
        return;
      }

      if (!announcement || announcement.dataset.seasonKey !== season.key) {
        removeAnnouncement();
        announcement = document.createElement("aside");
        announcement.className = "seasonal-announcement";
        announcement.dataset.seasonKey = season.key;
        announcement.setAttribute("role", "region");
        announcement.setAttribute("aria-label", "Seasonal announcement");

        const copy = document.createElement("div");
        copy.className = "seasonal-banner-copy";
        announcementTitle = document.createElement("strong");
        announcementTitle.className = "seasonal-banner-title";
        announcementMessage = document.createElement("span");
        announcementMessage.className = "seasonal-banner-message";
        copy.append(announcementTitle, announcementMessage);

        closeButton = document.createElement("button");
        closeButton.className = "seasonal-banner-close";
        closeButton.type = "button";
        closeButton.setAttribute("aria-label", "Dismiss seasonal announcement");
        closeButton.textContent = "×";
        closeHandler = () => {
          saveDismissal(season);
          removeAnnouncement();
          clearCountdown();
        };
        closeButton.addEventListener("click", closeHandler);
        announcement.append(copy, closeButton);

        const home = document.getElementById("home");
        if (home && home.parentNode) home.parentNode.insertBefore(announcement, home);
        else document.body.appendChild(announcement);
        document.body.classList.add("seasonal-banner-visible");
      }

      announcementTitle.textContent = season.heading;
      announcementMessage.textContent = season.message;
      if (season.showCountdown && !countdownLabel) {
        countdownLabel = document.createElement("span");
        countdownLabel.className = "seasonal-countdown";
        countdownLabel.setAttribute("aria-live", "off");
        announcement.querySelector(".seasonal-banner-copy").appendChild(countdownLabel);
      } else if (!season.showCountdown && countdownLabel) {
        countdownLabel.remove();
        countdownLabel = null;
      }
    }

    function createParticle(layer, season, index) {
      const particle = document.createElement("span");
      const duration = 10 + Math.random() * 11;
      const size = season.effect === "snow" ? 9 + Math.random() * 9 : 5 + Math.random() * 6;
      particle.className = `seasonal-particle seasonal-particle--${season.effect === "snow" ? "snow" : "confetti"}`;
      particle.setAttribute("aria-hidden", "true");
      particle.style.setProperty("--particle-x", `${Math.random() * 100}%`);
      particle.style.setProperty("--particle-rest-y", `${Math.random() * 88}vh`);
      particle.style.setProperty("--particle-size", `${size.toFixed(1)}px`);
      particle.style.setProperty("--particle-height", `${(size * 1.65).toFixed(1)}px`);
      particle.style.setProperty("--particle-duration", `${duration.toFixed(1)}s`);
      particle.style.setProperty("--particle-delay", `${-(Math.random() * duration).toFixed(1)}s`);
      particle.style.setProperty("--particle-drift", `${Math.round(Math.random() * 96 - 48)}px`);
      particle.style.setProperty("--particle-opacity", `${(0.2 + Math.random() * 0.48).toFixed(2)}`);
      particle.style.setProperty("--particle-color", index % 3 === 0 ? "#fff0c4" : season.colors.highlight);
      if (season.effect === "snow") particle.textContent = "❄";
      layer.appendChild(particle);
      return particle;
    }

    function createSparkles(layer, count) {
      for (let index = 0; index < count; index += 1) {
        const sparkle = document.createElement("span");
        const duration = 2.5 + Math.random() * 3;
        sparkle.className = "seasonal-sparkle";
        sparkle.setAttribute("aria-hidden", "true");
        sparkle.textContent = "✦";
        sparkle.style.setProperty("--sparkle-x", `${Math.random() * 96}%`);
        sparkle.style.setProperty("--sparkle-y", `${8 + Math.random() * 84}%`);
        sparkle.style.setProperty("--sparkle-size", `${8 + Math.random() * 8}px`);
        sparkle.style.setProperty("--sparkle-duration", `${duration.toFixed(1)}s`);
        sparkle.style.setProperty("--sparkle-delay", `${-(Math.random() * duration).toFixed(1)}s`);
        layer.appendChild(sparkle);
      }
    }

    function renderEffects(season) {
      if (effectsLayer) effectsLayer.remove();
      effectsLayer = document.createElement("div");
      effectsLayer.className = `seasonal-effects seasonal-effects--${season.effect}`;
      effectsLayer.setAttribute("aria-hidden", "true");
      const particleCount = window.innerWidth <= 600 ? Math.min(season.particleCount, 12) : season.particleCount;
      for (let index = 0; index < particleCount; index += 1) {
        createParticle(effectsLayer, season, index);
      }
      createSparkles(effectsLayer, season.sparkleCount);
      document.body.appendChild(effectsLayer);
    }

    function clearFireworks() {
      fireworkTimers.forEach(timer => window.clearTimeout(timer));
      fireworkTimers = [];
      if (effectsLayer) effectsLayer.querySelectorAll(".seasonal-firework").forEach(firework => firework.remove());
    }

    function syncSantaIcon(season) {
      const brand = document.querySelector(".nav-brand");
      if (!brand) return;

      const existingIcon = brand.querySelector(".seasonal-santa");
      if (!season || !season.showSanta) {
        if (existingIcon) existingIcon.remove();
        return;
      }
      if (existingIcon) return;

      const santa = document.createElement("span");
      santa.className = "seasonal-santa";
      santa.setAttribute("aria-hidden", "true");

      const image = document.createElement("img");
      const iconPath = window.location.protocol === "file:"
        ? new URL("public/images/santa-claus.svg", window.location.href).href
        : window.location.port === "5500"
          ? "/public/images/santa-claus.svg"
          : "/images/santa-claus.svg";
      image.src = iconPath;
      image.alt = "";
      image.width = 64;
      image.height = 64;
      image.decoding = "async";
      santa.appendChild(image);

      const logo = brand.querySelector(".nav-brand-logo");
      if (logo && logo.parentNode === brand) brand.insertBefore(santa, logo.nextSibling);
      else brand.appendChild(santa);
    }

    function playFireworks() {
      if (motionPreference.matches || !activeSeason || activeSeason.id !== "new-year" || !effectsLayer) return;
      clearFireworks();
      [0, 190].forEach((delay, index) => {
        const timer = window.setTimeout(() => {
          if (!effectsLayer || document.hidden) return;
          const firework = document.createElement("span");
          firework.className = "seasonal-firework";
          firework.setAttribute("aria-hidden", "true");
          firework.style.setProperty("--firework-x", index === 0 ? "24%" : "76%");
          firework.style.setProperty("--firework-y", index === 0 ? "27%" : "22%");
          effectsLayer.appendChild(firework);
          const cleanup = window.setTimeout(() => firework.remove(), 1900);
          fireworkTimers.push(cleanup);
        }, delay);
        fireworkTimers.push(timer);
      });
    }

    function clearTheme() {
      document.body.classList.remove("seasonal-active");
      EVENT_CONFIG.forEach(event => document.body.classList.remove(`seasonal-${event.id}`));
      document.body.style.removeProperty("--seasonal-accent");
      document.body.style.removeProperty("--seasonal-highlight");
      document.body.style.removeProperty("--seasonal-particle-color");
      const nav = document.querySelector("nav");
      if (nav) EVENT_CONFIG.forEach(event => nav.classList.remove(`seasonal-${event.id}`));
      syncSantaIcon(null);
      if (effectsLayer) effectsLayer.remove();
      effectsLayer = null;
      removeAnnouncement();
      clearCountdown();
      clearFireworks();
    }

    function isNewYearMidnight(previous, current) {
      return previous.getMonth() === 11
        && previous.getDate() === 31
        && current.getMonth() === 0
        && current.getDate() === 1
        && current.getFullYear() === previous.getFullYear() + 1;
    }

    function refresh() {
      const now = new Date();
      const crossedNewYear = isNewYearMidnight(observedDate, now);
      observedDate = now;
      const season = getSeason(now, previewMode);

      if (!season) {
        activeSeason = null;
        clearTheme();
        return;
      }

      syncSantaIcon(season);
      const changed = !activeSeason || activeSeason.key !== season.key;
      activeSeason = season;
      document.body.classList.add("seasonal-active");
      EVENT_CONFIG.forEach(event => document.body.classList.remove(`seasonal-${event.id}`));
      document.body.classList.add(season.themeClass);
      Object.entries(season.colors).forEach(([name, value]) => {
        document.body.style.setProperty(`--seasonal-${name}`, value);
      });

      const nav = document.querySelector("nav");
      if (nav) {
        EVENT_CONFIG.forEach(event => nav.classList.remove(`seasonal-${event.id}`));
        nav.classList.add(season.themeClass);
      }
      if (changed) renderEffects(season);
      renderAnnouncement(season);
      startCountdown(season);
      if (crossedNewYear && season.id === "new-year") playFireworks();
    }

    function scheduleNextDay() {
      if (dayTimer !== null) window.clearTimeout(dayTimer);
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 50);
      dayTimer = window.setTimeout(() => {
        dayTimer = null;
        refresh();
        scheduleNextDay();
      }, Math.max(1000, nextMidnight.getTime() - now.getTime()));
    }

    function onVisibilityChange() {
      if (document.hidden) {
        clearCountdown();
        return;
      }
      refresh();
      scheduleNextDay();
    }

    function onPageHide(event = {}) {
      if (dayTimer !== null) window.clearTimeout(dayTimer);
      dayTimer = null;
      clearCountdown();
      clearFireworks();
      if (event.persisted) return;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    }

    function onPageShow() {
      refresh();
      scheduleNextDay();
    }

    function destroy() {
      onPageHide({ persisted: false });
      clearTheme();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    refresh();
    scheduleNextDay();
    return { refresh, destroy };
  }

  return { getSeason, getUpcomingNewYear, getPreviewMode, init };
});
