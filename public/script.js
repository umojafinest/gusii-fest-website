
/* ==========================================
   GUSII FEST - CHRISTMAS & NEW YEAR EDITION
   MEGAPAY + SECURE BOOKING RECOVERY
========================================== */

const API_URL = "https://gusii-fest-website-55b21.containers.snapdeploy.app";

const festivalDate = new Date("2026-12-31T14:00:00+03:00");
const flashSaleExpiry = new Date("2026-12-26T00:00:00+03:00");

const STORAGE_KEYS = {
    bookingId: "gusiiFestBookingId",
    accessToken: "gusiiFestBookingAccessToken",
    uncertain: "gusiiFestRequestUncertain",
    requestId: "gusiiFestClientRequestId",
    recoverySecret: "gusiiFestRecoverySecret",
    pendingDetails: "gusiiFestPendingDetails"
};

let selectedTicket = "";
let bookingInProgress = false;
let verificationTimer = null;

let currentBookingId = null;
let currentBookingAccessToken = "";

let requestOutcomeUnknown = false;
let currentRequestId = "";
let currentRecoverySecret = "";
let pendingBookingDetails = null;

let recoveryReady = false;

// ==========================================
// 0. RESTORE SAVED BROWSER INFORMATION
// ==========================================

function loadSavedSession() {
    try {
        currentBookingId =
            sessionStorage.getItem(STORAGE_KEYS.bookingId) || null;

        currentBookingAccessToken =
            sessionStorage.getItem(STORAGE_KEYS.accessToken) || "";

        requestOutcomeUnknown =
            sessionStorage.getItem(STORAGE_KEYS.uncertain) === "true";

        currentRequestId =
            sessionStorage.getItem(STORAGE_KEYS.requestId) || "";

        currentRecoverySecret =
            sessionStorage.getItem(STORAGE_KEYS.recoverySecret) || "";

        const savedDetails =
            sessionStorage.getItem(STORAGE_KEYS.pendingDetails);

        pendingBookingDetails = savedDetails
            ? JSON.parse(savedDetails)
            : null;

    } catch (error) {
        console.warn("Unable to restore booking session:", error);
    }
}

loadSavedSession();

function saveRecoveryCredentials(requestId, secret) {
    currentRequestId = requestId;
    currentRecoverySecret = secret;

    try {
        sessionStorage.setItem(STORAGE_KEYS.requestId, requestId);
        sessionStorage.setItem(STORAGE_KEYS.recoverySecret, secret);
        sessionStorage.setItem(STORAGE_KEYS.uncertain, "true");

    } catch (error) {
        console.error("Unable to save recovery credentials:", error);

        throw new Error(
            "Your browser could not save recovery information. Please enable browser storage before booking."
        );
    }
}

function savePendingDetails(details) {
    pendingBookingDetails = details;

    try {
        sessionStorage.setItem(
            STORAGE_KEYS.pendingDetails,
            JSON.stringify(details)
        );

    } catch (error) {
        console.error("Unable to save booking details:", error);

        throw new Error(
            "Unable to save your booking information in this browser."
        );
    }
}

function saveBookingCredentials(bookingId, accessToken) {
    currentBookingId = bookingId;
    currentBookingAccessToken = accessToken;

    requestOutcomeUnknown = false;

    try {
        sessionStorage.setItem(STORAGE_KEYS.bookingId, bookingId);
        sessionStorage.setItem(STORAGE_KEYS.accessToken, accessToken);

        sessionStorage.removeItem(STORAGE_KEYS.uncertain);
        sessionStorage.removeItem(STORAGE_KEYS.pendingDetails);

    } catch (error) {
        console.error("Unable to save booking credentials:", error);
    }
}

function markRequestUncertain() {
    requestOutcomeUnknown = true;

    try {
        sessionStorage.setItem(STORAGE_KEYS.uncertain, "true");

    } catch (error) {
        console.warn("Unable to save uncertain state:", error);
    }
}

function clearBookingCredentials() {
    currentBookingId = null;
    currentBookingAccessToken = "";

    currentRequestId = "";
    currentRecoverySecret = "";

    pendingBookingDetails = null;
    requestOutcomeUnknown = false;

    try {
        Object.values(STORAGE_KEYS).forEach(key => {
            sessionStorage.removeItem(key);
        });

    } catch (error) {
        console.warn("Unable to clear booking session:", error);
    }
}

// ==========================================
// 1. SECURE REQUEST CREDENTIAL GENERATION
// ==========================================

function generateSecureSecret() {
    if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error(
            "Secure browser encryption is unavailable. Please use a modern browser over HTTPS."
        );
    }

    const bytes = new Uint8Array(32);

    window.crypto.getRandomValues(bytes);

    return Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}

function createNewRecoveryCredentials() {
    const requestId = generateSecureSecret();
    const recoverySecret = generateSecureSecret();

    saveRecoveryCredentials(requestId, recoverySecret);
}

// ==========================================
// 2. RECOVER BOOKING FROM SERVER
// ==========================================

async function recoverBookingFromServer() {
    if (!currentRequestId || !currentRecoverySecret) {
        return {
            success: false,
            reason: "missing_credentials"
        };
    }

    try {
        const response = await fetch(
            API_URL + "/api/bookings/recover",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                cache: "no-store",
                body: JSON.stringify({
                    clientRequestId: currentRequestId,
                    clientRecoverySecret: currentRecoverySecret
                })
            }
        );

        const result = await response.json();

        if (response.ok && result.success) {
            if (!result.bookingId || !result.bookingAccessToken) {
                return {
                    success: false,
                    reason: "incomplete_response"
                };
            }

            saveBookingCredentials(
                result.bookingId,
                result.bookingAccessToken
            );

            recoveryReady = true;

            return {
                success: true,
                booking: result
            };
        }

        if (response.status === 404) {
            return {
                success: false,
                reason: "not_found"
            };
        }

        return {
            success: false,
            reason: "server_error",
            message: result.message
        };

    } catch (error) {
        console.error("Booking recovery request failed:", error);

        return {
            success: false,
            reason: "network_error"
        };
    }
}

// ==========================================
// 3. TICKET PRICES
// ==========================================

function isFlashSaleActive() {
    return new Date() < flashSaleExpiry;
}

function getTicketPrice(ticket) {
    switch (String(ticket).toLowerCase()) {
        case "regular":
            return isFlashSaleActive() ? 700 : 1000;

        case "vip":
            return 2500;

        case "vvip":
            return 3500;

        default:
            return 0;
    }
}

function formatPrice(amount) {
    return "KSh " + Number(amount).toLocaleString("en-KE");
}

// ==========================================
// 4. FESTIVAL COUNTDOWN
// ==========================================

function updateTimer(target, prefix = "") {
    const distance = Math.max(
        0,
        target.getTime() - Date.now()
    );

    const values = {
        days: Math.floor(distance / 86400000),
        hours: Math.floor((distance / 3600000) % 24),
        minutes: Math.floor((distance / 60000) % 60),
        seconds: Math.floor((distance / 1000) % 60)
    };

    Object.entries(values).forEach(([key, value]) => {
        const element = document.getElementById(prefix + key);

        if (element) {
            element.textContent =
                String(value).padStart(2, "0");
        }
    });
}

function updateCountdowns() {
    updateTimer(festivalDate);
    updateTimer(flashSaleExpiry, "sale-");

    if (Date.now() >= festivalDate.getTime()) {
        const heading = document.querySelector(
            ".countdown-section h2"
        );

        if (heading) {
            heading.textContent = "FESTIVAL START TIME REACHED";
        }
    }
}

updateCountdowns();
setInterval(updateCountdowns, 1000);

// ==========================================
// 5. FLASH SALE
// ==========================================

function updateTicketPrices() {
    const regularPrice =
        document.getElementById("regular-price");

    const originalPrice =
        document.getElementById("regular-original");

    const saleExpiry =
        document.getElementById("sale-expiry");

    const saleSection =
        document.getElementById("flash-sale");

    const saleTag = document.querySelector(
        ".ticket-card .popular-tag"
    );

    if (regularPrice) {
        regularPrice.textContent =
            formatPrice(getTicketPrice("Regular"));
    }

    const saleHeading = saleSection
        ? saleSection.querySelector("h2 span")
        : null;

    if (saleHeading && isFlashSaleActive()) {
        saleHeading.textContent = "ONLY KSH 1!";
    }

    if (!isFlashSaleActive()) {
        if (originalPrice) {
            originalPrice.style.display = "none";
        }

        if (saleExpiry) {
            saleExpiry.style.display = "none";
        }

        if (saleSection) {
            saleSection.style.display = "none";
        }

        if (
            saleTag &&
            saleTag.textContent.includes("FLASH")
        ) {
            saleTag.style.display = "none";
        }
    }
}

updateTicketPrices();
setInterval(updateTicketPrices, 1000);

// ==========================================
// 6. CHRISTMAS SNOWFALL
// ==========================================

function createSnowfall() {
    const container =
        document.querySelector(".snow-container");

    if (!container) return;

    if (
        window.matchMedia(
            "(prefers-reduced-motion: reduce)"
        ).matches
    ) {
        return;
    }

    container.replaceChildren();

    for (let i = 0; i < 45; i++) {
        const snowflake = document.createElement("span");

        snowflake.className = "snowflake";

        snowflake.textContent =
            Math.random() > 0.5 ? "❄" : "•";

        snowflake.style.left =
            Math.random() * 100 + "%";

        snowflake.style.fontSize =
            8 + Math.random() * 15 + "px";

        snowflake.style.opacity =
            0.3 + Math.random() * 0.6;

        snowflake.style.animationDuration =
            7 + Math.random() * 10 + "s";

        snowflake.style.animationDelay =
            -Math.random() * 15 + "s";

        container.appendChild(snowflake);
    }
}

createSnowfall();

// ==========================================
// 7. BOOKING MESSAGE
// ==========================================

function showBookingMessage(
    message,
    color = "#ffb13b"
) {
    const element =
        document.getElementById("bookingMessage");

    if (!element) return;

    element.style.color = color;
    element.textContent = message;
}

// ==========================================
// 8. BOOKING MODAL
// ==========================================

function selectTicket(ticketType) {
    if (bookingInProgress) return;

    if (
        currentBookingId ||
        requestOutcomeUnknown ||
        currentRequestId
    ) {
        alert(
            "You have an existing booking that needs attention. " +
            "Please recover or check its status before making another booking."
        );

        return;
    }

    const unitPrice = getTicketPrice(ticketType);

    if (!unitPrice) return;

    selectedTicket = ticketType;

    const oldModal =
        document.getElementById("ticketModal");

    if (oldModal) oldModal.remove();

    const modal = document.createElement("div");

    modal.id = "ticketModal";
    modal.className = "ticket-modal";

    modal.innerHTML = `
        <div class="ticket-modal-content"
             role="dialog"
             aria-modal="true"
             aria-labelledby="bookingTitle">

            <button class="close-modal"
                    id="closeModal"
                    aria-label="Close booking">
                &times;
            </button>

            <span class="section-label">GUSII FEST BOOKING</span>

            <h2 id="bookingTitle">
                GET YOUR <span>TICKET.</span>
            </h2>

            <p class="modal-description">
                Enter your details to book your festival tickets.
            </p>

            <div class="booking-summary">
                <span>SELECTED TICKET</span>
                <strong id="selectedTicketName"></strong>
                <p>Price per ticket: ${formatPrice(unitPrice)}</p>
                <p id="bookingTotal">Total: ${formatPrice(unitPrice)}</p>
            </div>

            <label for="ticketName">Full Name</label>

            <input type="text"
                   id="ticketName"
                   placeholder="Enter your full name"
                   maxlength="100"
                   autocomplete="name"
                   required>

            <label for="ticketPhone">M-Pesa Phone Number</label>

            <input type="tel"
                   id="ticketPhone"
                   placeholder="07XXXXXXXX"
                   maxlength="13"
                   autocomplete="tel"
                   required>

            <label for="ticketQuantity">Number of Tickets</label>

            <input type="number"
                   id="ticketQuantity"
                   value="1"
                   min="1"
                   max="10"
                   required>

            <button class="modal-pay-button"
                    id="continueBooking">
                SEND M-PESA PROMPT →
            </button>

            <p class="secure-note">
                🔒 Secure payment powered by MegaPay.
            </p>

            <p id="bookingMessage"
               class="booking-message"
               aria-live="polite"></p>

            <div id="ticketResults"></div>
        </div>
    `;

    document.body.appendChild(modal);
    document.body.style.overflow = "hidden";

    document.getElementById("selectedTicketName")
        .textContent = ticketType;

    document.getElementById("closeModal").onclick =
        closeTicketModal;

    modal.addEventListener("click", function(event) {
        if (event.target === modal) {
            closeTicketModal();
        }
    });

    document.getElementById("ticketQuantity")
        .addEventListener("input", function() {
            const quantity = Number(this.value);

            const total =
                document.getElementById("bookingTotal");

            if (
                Number.isInteger(quantity) &&
                quantity >= 1 &&
                quantity <= 10
            ) {
                total.textContent =
                    "Total: " +
                    formatPrice(
                        getTicketPrice(selectedTicket) * quantity
                    );
            } else {
                total.textContent = "Enter 1–10 tickets.";
            }
        });

    document.getElementById("continueBooking").onclick =
        validateBooking;

    document.getElementById("ticketName").focus();
}

// ==========================================
// 9. CLOSE BOOKING MODAL
// ==========================================

function closeTicketModal() {
    const modal =
        document.getElementById("ticketModal");

    if (modal) {
        modal.remove();
    }

    document.body.style.overflow = "";

    if (verificationTimer) {
        clearTimeout(verificationTimer);
        verificationTimer = null;
    }
}

// ==========================================
// 10. VALIDATE BOOKING
// ==========================================

function validatePhone(phone) {
    return /^(?:\+254|254|0)[17]\d{8}$/.test(phone);
}

async function validateBooking() {
    const button =
        document.getElementById("continueBooking");

    const nameInput =
        document.getElementById("ticketName");

    const phoneInput =
        document.getElementById("ticketPhone");

    const quantityInput =
        document.getElementById("ticketQuantity");

    if (!button || bookingInProgress) return;

    const name = nameInput.value.trim();

    const phone = phoneInput.value
        .trim()
        .replace(/\s/g, "");

    const quantity = Number(quantityInput.value);

    if (!name || name.length > 100) {
        showBookingMessage(
            "Please enter your full name.",
            "#ff5555"
        );

        nameInput.focus();
        return;
    }

    if (!validatePhone(phone)) {
        showBookingMessage(
            "Please enter a valid Kenyan M-Pesa number.",
            "#ff5555"
        );

        phoneInput.focus();
        return;
    }

    if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 10
    ) {
        showBookingMessage(
            "Please select between 1 and 10 tickets.",
            "#ff5555"
        );

        quantityInput.focus();
        return;
    }

    if (!selectedTicket) {
        showBookingMessage(
            "Please select a ticket first.",
            "#ff5555"
        );

        return;
    }

    const details = {
        name,
        phone,
        ticket: selectedTicket,
        quantity
    };

    try {
        if (!currentRequestId || !currentRecoverySecret) {
            createNewRecoveryCredentials();
        }

        savePendingDetails(details);

    } catch (error) {
        showBookingMessage(error.message, "#ff5555");
        return;
    }

    bookingInProgress = true;
    button.disabled = true;
    button.textContent = "PROCESSING BOOKING...";

    showBookingMessage(
        "Preparing your secure booking. Please wait."
    );

    await submitSavedBooking();
}

// ==========================================
// 11. SUBMIT USING SAME REQUEST CREDENTIALS
// ==========================================

async function submitSavedBooking() {
    const button =
        document.getElementById("continueBooking");

    if (
        !currentRequestId ||
        !currentRecoverySecret ||
        !pendingBookingDetails
    ) {
        bookingInProgress = false;

        if (button) {
            button.disabled = false;
            button.textContent = "SEND M-PESA PROMPT →";
        }

        showBookingMessage(
            "Saved recovery details are missing. Please contact support.",
            "#ff5555"
        );

        return;
    }

    function handleMissingProviderReference(booking) {
        if (
            booking &&
            booking.hasProviderReference === false &&
            booking.paymentStatus !== "paid"
        ) {
            bookingInProgress = false;

            showBookingMessage(
                booking.message ||
                "Your booking was recovered, but its MegaPay payment reference is unavailable. Contact festival support before paying again.",
                "#ffb13b"
            );

            if (button) {
                button.disabled = false;
                button.textContent = "CONTACT FESTIVAL SUPPORT";
                button.onclick = null;
            }

            return true;
        }

        return false;
    }

    try {
        const response = await fetch(
            API_URL + "/api/mpesa/stkpush",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                cache: "no-store",
                body: JSON.stringify({
                    ...pendingBookingDetails,
                    clientRequestId: currentRequestId,
                    clientRecoverySecret: currentRecoverySecret
                })
            }
        );

        const result = await response.json();

        if (
            response.ok &&
            result.success &&
            result.bookingId &&
            result.bookingAccessToken
        ) {
            saveBookingCredentials(
                result.bookingId,
                result.bookingAccessToken
            );

            if (handleMissingProviderReference(result)) {
                return;
            }

            bookingInProgress = true;

            if (button) {
                button.disabled = true;
                button.textContent = "WAITING FOR PAYMENT...";
            }

            if (result.reused) {
                showBookingMessage(
                    "Your existing booking was recovered. No new payment prompt was sent."
                );
            } else {
                showBookingMessage(
                    "M-Pesa prompt sent. Enter your PIN to complete payment."
                );
            }

            await verifyPayment(currentBookingId, 0);
            return;
        }

        if (
            result.bookingId &&
            result.bookingAccessToken
        ) {
            saveBookingCredentials(
                result.bookingId,
                result.bookingAccessToken
            );

            markRequestUncertain();

            if (handleMissingProviderReference(result)) {
                return;
            }

            showBookingMessage(
                result.message ||
                "Your booking needs payment verification.",
                "#ff5555"
            );

            bookingInProgress = false;

            if (button) {
                button.disabled = false;
                button.textContent = "CHECK PAYMENT STATUS";
                button.onclick = openRecoveryModal;
            }

            return;
        }

        markRequestUncertain();

        const recovery =
            await recoverBookingFromServer();

        if (recovery.success) {
            if (handleMissingProviderReference(recovery.booking)) {
                return;
            }

            bookingInProgress = false;

            showBookingMessage(
                "Your booking was recovered. Checking payment status."
            );

            await verifyPayment(currentBookingId, 0);
            return;
        }

        bookingInProgress = false;

        if (button) {
            button.disabled = false;
            button.textContent = "RETRY SAME BOOKING SAFELY";
            button.onclick = retrySavedBooking;
        }

        showBookingMessage(
            recovery.reason === "not_found"
                ? "No saved booking was found yet. You can retry this same request safely without creating a duplicate."
                : (
                    result.message ||
                    "We could not confirm your booking. Your recovery information is saved. Please retry safely or contact support."
                ),
            "#ff5555"
        );

    } catch (error) {
        console.error("Booking request failed:", error);

        markRequestUncertain();

        const recovery =
            await recoverBookingFromServer();

        if (recovery.success) {
            if (handleMissingProviderReference(recovery.booking)) {
                return;
            }

            bookingInProgress = false;

            showBookingMessage(
                "Your booking was recovered. Checking payment status."
            );

            await verifyPayment(currentBookingId, 0);
            return;
        }

        bookingInProgress = false;

        if (button) {
            button.disabled = false;
            button.textContent = "RETRY SAME BOOKING SAFELY";
            button.onclick = retrySavedBooking;
        }

        showBookingMessage(
            "The connection was interrupted. Your recovery information is saved. Retry the same booking safely; do not start a new booking.",
            "#ff5555"
        );
    }
}

// ==========================================
// 12. SAFE RETRY
// ==========================================

async function retrySavedBooking() {
    if (bookingInProgress) return;

    if (currentBookingId && currentBookingAccessToken) {
        openRecoveryModal();
        return;
    }

    if (!currentRequestId || !currentRecoverySecret) {
        showBookingMessage(
            "Recovery credentials are missing. Please contact support.",
            "#ff5555"
        );

        return;
    }

    bookingInProgress = true;

    const button =
        document.getElementById("continueBooking");

    if (button) {
        button.disabled = true;
        button.textContent = "RECOVERING BOOKING...";
    }

    showBookingMessage(
        "Checking whether your original booking was saved."
    );

    const recovery =
        await recoverBookingFromServer();

    if (recovery.success) {
        const booking = recovery.booking;

        if (
            booking.hasProviderReference === false &&
            booking.paymentStatus !== "paid"
        ) {
            bookingInProgress = false;

            showBookingMessage(
                booking.message ||
                "Your booking was recovered, but its MegaPay payment reference is unavailable. Contact festival support before paying again.",
                "#ffb13b"
            );

            if (button) {
                button.disabled = false;
                button.textContent = "CONTACT FESTIVAL SUPPORT";
                button.onclick = null;
            }

            return;
        }

        showBookingMessage(
            "Your original booking has been recovered."
        );

        await verifyPayment(currentBookingId, 0);
        return;
    }

    if (recovery.reason !== "not_found") {
        bookingInProgress = false;

        if (button) {
            button.disabled = false;
            button.textContent = "RETRY SAME BOOKING SAFELY";
        }

        showBookingMessage(
            "We could not reach the recovery service. Please try again later.",
            "#ff5555"
        );

        return;
    }

    showBookingMessage(
        "No booking was found. Retrying with the original secure request."
    );

    if (button) {
        button.textContent = "RETRYING BOOKING...";
    }

    await submitSavedBooking();
}

// ==========================================
// 13. DISPLAY ISSUED TICKETS
// ==========================================

function displayTickets(tickets) {
    const container =
        document.getElementById("ticketResults");

    if (!container) return;

    container.replaceChildren();

    if (!Array.isArray(tickets) || tickets.length === 0) {
        return;
    }

    const heading = document.createElement("h3");

    heading.textContent = "Your Festival Tickets";
    heading.style.color = "#39d98a";

    container.appendChild(heading);

    tickets.forEach(function(ticket, index) {
        const ticketNumber =
            ticket.ticketNumber || ticket.ticket_number;

        if (!ticketNumber) return;

        const ticketCard =
            document.createElement("div");

        ticketCard.className = "booking-summary";

        const label = document.createElement("span");
        label.textContent = "TICKET " + (index + 1);

        const number = document.createElement("strong");
        number.textContent = ticketNumber;

        ticketCard.appendChild(label);
        ticketCard.appendChild(number);

        container.appendChild(ticketCard);
    });
}

// ==========================================
// 14. VERIFY MEGAPAY PAYMENT
// ==========================================

async function verifyPayment(bookingId, attempt = 0) {
    const button =
        document.getElementById("continueBooking");

    if (
        !button ||
        !document.getElementById("ticketModal")
    ) {
        bookingInProgress = false;
        return;
    }

    if (!currentBookingAccessToken || !bookingId) {
        showBookingMessage(
            "Secure booking credentials are missing. Recover your booking or contact support.",
            "#ff5555"
        );

        bookingInProgress = false;
        button.disabled = false;
        button.textContent = "RECOVER BOOKING";
        button.onclick = retrySavedBooking;

        return;
    }

    const maxAttempts = 20;

    try {
        showBookingMessage(
            "Checking payment status... Please wait."
        );

        const response = await fetch(
            API_URL + "/api/mpesa/verify",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                cache: "no-store",
                body: JSON.stringify({
                    bookingId,
                    bookingAccessToken: currentBookingAccessToken
                })
            }
        );

        const result = await response.json();

        if (
            response.ok &&
            result.success &&
            result.paymentStatus === "paid"
        ) {
            showBookingMessage(
                "Payment confirmed! Your tickets have been issued.",
                "#39d98a"
            );

            displayTickets(result.tickets);

            button.textContent = "BOOKING CONFIRMED";
            button.disabled = true;

            clearBookingCredentials();

            bookingInProgress = false;
            return;
        }

        if (response.status === 409) {
            showBookingMessage(
                result.message ||
                "Payment is not yet verified. Do not make another payment. Contact festival support if this continues.",
                "#ffb13b"
            );

            button.textContent = "CHECK STATUS AGAIN";
            button.disabled = false;

            bookingInProgress = false;

            button.onclick = function() {
                if (bookingInProgress) return;

                bookingInProgress = true;
                button.disabled = true;

                verifyPayment(bookingId, 0);
            };

            return;
        }

        if (
            response.status === 400 ||
            response.status === 401 ||
            response.status === 403 ||
            response.status === 404
        ) {
            showBookingMessage(
                result.message ||
                "We could not verify this booking. Please contact festival support.",
                "#ff5555"
            );

            button.textContent = "CONTACT SUPPORT";
            button.disabled = true;

            bookingInProgress = false;
            return;
        }

        if (attempt >= maxAttempts) {
            showBookingMessage(
                "Payment is not yet confirmed. Reference: " +
                bookingId +
                ". Check the payment status before booking again."
            );

            button.textContent = "CHECK PAYMENT STATUS";
            button.disabled = false;

            bookingInProgress = false;

            button.onclick = function() {
                if (bookingInProgress) return;

                bookingInProgress = true;
                button.disabled = true;

                verifyPayment(bookingId, 0);
            };

            return;
        }

        showBookingMessage(
            "Waiting for payment confirmation. Reference: " +
            bookingId
        );

        button.textContent = "VERIFYING PAYMENT...";
        button.disabled = true;

        verificationTimer = setTimeout(function() {
            verifyPayment(bookingId, attempt + 1);
        }, 5000);

    } catch (error) {
        console.error("Payment verification error:", error);

        showBookingMessage(
            "Unable to verify payment. Reference: " +
            bookingId +
            ". Do not make another payment yet.",
            "#ff5555"
        );

        button.textContent = "CHECK PAYMENT STATUS";
        button.disabled = false;

        bookingInProgress = false;

        button.onclick = function() {
            if (bookingInProgress) return;

            bookingInProgress = true;
            button.disabled = true;

            verifyPayment(bookingId, 0);
        };
    }
}

// ==========================================
// 15. OPEN RECOVERY MODAL
// ==========================================

function openRecoveryModal() {
    if (!currentBookingId || !currentBookingAccessToken) {
        return;
    }

    if (document.getElementById("ticketModal")) {
        return;
    }

    const modal = document.createElement("div");

    modal.id = "ticketModal";
    modal.className = "ticket-modal";

    modal.innerHTML = `
        <div class="ticket-modal-content"
             role="dialog"
             aria-modal="true"
             aria-labelledby="recoveryTitle">

            <button class="close-modal"
                    id="closeModal"
                    aria-label="Close booking">
                &times;
            </button>

            <span class="section-label">GUSII FEST BOOKING</span>

            <h2 id="recoveryTitle">
                RESUME YOUR <span>BOOKING.</span>
            </h2>

            <p class="modal-description">
                We found a previously saved booking in this browser.
            </p>

            <div class="booking-summary">
                <span>BOOKING REFERENCE</span>
                <strong id="recoveryBookingId"></strong>
            </div>

            <p id="bookingMessage"
               class="booking-message"
               aria-live="polite">
                You can check the payment status without making another payment.
            </p>

            <button class="modal-pay-button"
                    id="continueBooking">
                CHECK PAYMENT STATUS
            </button>

            <div id="ticketResults"></div>
        </div>
    `;

    document.body.appendChild(modal);
    document.body.style.overflow = "hidden";

    document.getElementById("recoveryBookingId")
        .textContent = currentBookingId;

    document.getElementById("closeModal").onclick =
        closeTicketModal;

    modal.addEventListener("click", function(event) {
        if (event.target === modal) {
            closeTicketModal();
        }
    });

    document.getElementById("continueBooking").onclick =
        function() {
            if (bookingInProgress) return;

            bookingInProgress = true;
            this.disabled = true;
            this.textContent = "VERIFYING PAYMENT...";

            verifyPayment(currentBookingId, 0);
        };
}

// ==========================================
// 16. RECOVERY NOTICE
// ==========================================

function showRecoveryNotice(
    titleText,
    messageText,
    actionText,
    action
) {
    const oldNotice =
        document.getElementById("bookingRecovery");

    if (oldNotice) oldNotice.remove();

    const notice = document.createElement("div");

    notice.id = "bookingRecovery";

    notice.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 99999;
        background: #111827;
        color: white;
        padding: 18px;
        border: 1px solid #38bdf8;
        border-radius: 12px;
        max-width: 320px;
        box-shadow: 0 5px 25px rgba(0,0,0,0.4);
    `;

    const title = document.createElement("strong");
    title.textContent = titleText;

    const message = document.createElement("p");
    message.textContent = messageText;

    notice.appendChild(title);
    notice.appendChild(message);

    if (actionText && typeof action === "function") {
        const button = document.createElement("button");

        button.textContent = actionText;

        button.style.cssText = `
            display: block;
            width: 100%;
            margin-top: 10px;
            padding: 10px;
            cursor: pointer;
        `;

        button.onclick = action;

        notice.appendChild(button);
    }

    const closeButton = document.createElement("button");

    closeButton.textContent = "CLOSE";

    closeButton.style.cssText = `
        display: block;
        width: 100%;
        margin-top: 8px;
        padding: 8px;
        cursor: pointer;
    `;

    closeButton.onclick = function() {
        notice.remove();
    };

    notice.appendChild(closeButton);

    document.body.appendChild(notice);
}

// ==========================================
// 17. RESTORE PENDING BOOKING
// ==========================================

async function restorePendingBooking() {
    if (
        currentBookingId &&
        currentBookingAccessToken
    ) {
        showRecoveryNotice(
            "Pending Gusii Fest Booking",
            "A saved booking was found. You can resume payment verification.",
            "CHECK PAYMENT STATUS",
            openRecoveryModal
        );

        return;
    }

    if (currentRequestId && currentRecoverySecret) {
        showRecoveryNotice(
            "Recovering Your Booking",
            "Checking your previously saved booking securely...",
            null,
            null
        );

        const recovery =
            await recoverBookingFromServer();

        const notice =
            document.getElementById("bookingRecovery");

        if (notice) notice.remove();

        if (recovery.success) {
            const booking = recovery.booking;

            if (
                booking.hasProviderReference === false &&
                booking.paymentStatus !== "paid"
            ) {
                showRecoveryNotice(
                    "Booking Recovered - Assistance Needed",
                    booking.message ||
                    "Your booking was recovered, but its MegaPay payment reference is unavailable. Contact festival support before paying again.",
                    null,
                    null
                );

                return;
            }

            showRecoveryNotice(
                "Booking Recovered",
                "Your previous booking has been recovered. You can safely check its payment status.",
                "CHECK PAYMENT STATUS",
                openRecoveryModal
            );

            return;
        }

        if (recovery.reason === "not_found") {
            showRecoveryNotice(
                "Booking Needs Attention",
                "No saved booking was found yet. Your original secure request details are still saved in this browser.",
                "RETRY SAME BOOKING SAFELY",
                retrySavedBooking
            );

            return;
        }

        showRecoveryNotice(
            "Booking Recovery Pending",
            "We could not reach the recovery service. Your saved recovery information has not been cleared. Please try again later.",
            "TRY RECOVERY AGAIN",
            restorePendingBooking
        );

        return;
    }

    if (requestOutcomeUnknown) {
        showRecoveryNotice(
            "Booking Needs Assistance",
            "A previous payment request could not be confirmed. This older request has no saved recovery credentials. Contact festival support before trying again.",
            null,
            null
        );
    }
}

// ==========================================
// 18. WEBSITE READY
// ==========================================

restorePendingBooking();

console.log("GUSII FEST 1.0 loaded successfully!");
console.log("MegaPay frontend initialized.");
console.log("Secure booking recovery initialized.");
console.log("Festival countdown initialized.");
console.log("Ticket booking initialized.");

// ==========================================
// 19. FIND MY TICKET - SECURE TICKET RECOVERY
// ==========================================

(function initializeFindMyTicket() {
    const form = document.getElementById("findTicketForm");

    if (!form) return;

    const message =
        document.getElementById("findTicketMessage");

    const results =
        document.getElementById("recoveredTicketResults");

    const submitButton =
        document.getElementById("findTicketButton");

    let lookupInProgress = false;

    function showFindMessage(text, color = "#ffb13b") {
        if (!message) return;

        message.textContent = text;
        message.style.color = color;
        message.style.marginTop = "15px";
    }

    function clearFindResults() {
        if (results) {
            results.replaceChildren();
        }
    }

    // ======================================
    // LOAD QR LIBRARY
    // ======================================

    function loadQRCodeLibrary() {
        return new Promise((resolve, reject) => {
            if (typeof window.QRCode !== "undefined") {
                resolve();
                return;
            }

            let script = document.getElementById(
                "gusiiQRCodeLibrary"
            );

            if (script) {
                script.addEventListener("load", function() {
                    if (typeof window.QRCode !== "undefined") {
                        resolve();
                    } else {
                        reject(new Error("QR library did not initialize."));
                    }
                }, { once: true });

                script.addEventListener("error", function() {
                    script.remove();
                    reject(new Error("QR library failed to load."));
                }, { once: true });

                return;
            }

            script = document.createElement("script");

            script.id = "gusiiQRCodeLibrary";
            script.src =
                "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";

            script.onload = function() {
                if (typeof window.QRCode !== "undefined") {
                    resolve();
                } else {
                    script.remove();
                    reject(new Error("QR library did not initialize."));
                }
            };

            script.onerror = function() {
                script.remove();
                reject(new Error("QR library failed to load."));
            };

            document.head.appendChild(script);
        });
    }

    // ======================================
    // CREATE TICKET CARD AND QR CODE
    // ======================================

    function createTicketCard(ticket, index, qrReady) {
        const card = document.createElement("div");

        card.style.cssText = `
            background: #111;
            border: 1px solid rgba(255,255,255,0.15);
            border-radius: 14px;
            padding: 20px;
            margin-top: 18px;
            text-align: center;
            color: white;
        `;

        const heading = document.createElement("h3");
        heading.textContent = "GUSII FEST TICKET " + (index + 1);

        const number = document.createElement("p");
        number.textContent = ticket.ticketNumber;

        number.style.cssText = `
            font-size: 19px;
            font-weight: 800;
            color: #39d98a;
            overflow-wrap: anywhere;
            margin: 15px 0;
        `;

        const status = document.createElement("p");

        status.textContent =
            "STATUS: " +
            String(ticket.status || "VALID").toUpperCase();

        const qrHeading = document.createElement("p");

        qrHeading.textContent =
            "PRESENT THIS QR CODE AT THE FESTIVAL";

        qrHeading.style.cssText = `
            font-size: 12px;
            margin-top: 18px;
        `;

        const qrContainer = document.createElement("div");

        qrContainer.style.cssText = `
            display: flex;
            justify-content: center;
            align-items: center;
            background: white;
            padding: 12px;
            border-radius: 10px;
            width: fit-content;
            max-width: 100%;
            min-width: 190px;
            min-height: 190px;
            margin: 12px auto;
        `;

        card.appendChild(heading);
        card.appendChild(number);
        card.appendChild(status);
        card.appendChild(qrHeading);
        card.appendChild(qrContainer);

        if (qrReady && ticket.qrToken) {
            try {
                new window.QRCode(qrContainer, {
                    text: ticket.qrToken,
                    width: 190,
                    height: 190,
                    colorDark: "#000000",
                    colorLight: "#ffffff",
                    correctLevel: window.QRCode.CorrectLevel.H
                });

            } catch (error) {
                console.error("QR rendering failed:", error);

                qrContainer.textContent =
                    "QR code could not be generated.";
            }

        } else {
            qrContainer.textContent =
                "QR code temporarily unavailable.";
        }

        const note = document.createElement("p");

        note.textContent =
            "Keep this ticket safe. Do not share its QR code.";

        note.style.cssText = `
            font-size: 12px;
            color: #cccccc;
            margin-top: 12px;
        `;

        card.appendChild(note);

        return card;
    }

    // ======================================
    // DISPLAY RECOVERED TICKETS
    // ======================================

    function displayRecoveredTickets(data, bookingId, qrReady) {
        clearFindResults();

        const heading = document.createElement("h3");

        heading.textContent = "YOUR GUSII FEST TICKETS";

        heading.style.cssText = `
            color: #39d98a;
            margin-top: 25px;
            text-align: center;
        `;

        results.appendChild(heading);

        const bookingInfo = document.createElement("p");

        const reference =
            data.booking?.bookingId ||
            data.booking?.id ||
            data.booking?.booking_id ||
            bookingId;

        bookingInfo.textContent =
            "Booking reference: " + reference;

        bookingInfo.style.cssText = `
            text-align: center;
            color: white;
            overflow-wrap: anywhere;
        `;

        results.appendChild(bookingInfo);

        data.tickets.forEach(function(ticket, index) {
            if (!ticket.ticketNumber || !ticket.qrToken) {
                return;
            }

            results.appendChild(
                createTicketCard(ticket, index, qrReady)
            );
        });
    }

    // ======================================
    // FIND MY TICKET FORM
    // ======================================

    form.addEventListener("submit", async function(event) {
        event.preventDefault();

        if (lookupInProgress) return;

        clearFindResults();

        const bookingId = document
            .getElementById("findBookingId")
            .value.trim();

        const phone = document
            .getElementById("findPhone")
            .value.trim();

        const receipt = document
            .getElementById("findReceipt")
            .value.trim()
            .toUpperCase();

        if (!/^FEST-[a-f0-9-]{36}$/i.test(bookingId)) {
            showFindMessage(
                "Please enter your complete booking reference.",
                "#ff5555"
            );

            return;
        }

        if (
            !/^(?:\+254|254|0)[17]\d{8}$/.test(
                phone.replace(/\s/g, "")
            )
        ) {
            showFindMessage(
                "Please enter a valid Kenyan M-Pesa phone number.",
                "#ff5555"
            );

            return;
        }

        if (!/^[A-Z0-9]{8,20}$/.test(receipt)) {
            showFindMessage(
                "Please enter a valid M-Pesa receipt number.",
                "#ff5555"
            );

            return;
        }

        lookupInProgress = true;

        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent =
                "SEARCHING FOR YOUR TICKET...";
        }

        showFindMessage(
            "Checking your booking securely. Please wait..."
        );

        try {
            const response = await fetch(
                API_URL + "/api/tickets/find",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    cache: "no-store",
                    body: JSON.stringify({
                        bookingId,
                        phone,
                        receipt
                    })
                }
            );

            const data = await response.json();

            if (!response.ok || !data.success) {
                showFindMessage(
                    data.message ||
                    "We could not find a matching issued ticket. Check your details and try again.",
                    "#ff5555"
                );

                return;
            }

            if (
                !Array.isArray(data.tickets) ||
                !data.tickets.length
            ) {
                showFindMessage(
                    "Your booking was found, but no issued tickets were returned. Please contact festival support.",
                    "#ff5555"
                );

                return;
            }

            const validTickets = data.tickets.filter(ticket =>
                ticket &&
                ticket.ticketNumber &&
                ticket.qrToken
            );

            if (!validTickets.length) {
                showFindMessage(
                    "Ticket information is incomplete. Please contact festival support.",
                    "#ff5555"
                );

                return;
            }

            data.tickets = validTickets;

            // Load the QR library BEFORE creating the ticket cards.
            let qrReady = false;

            try {
                await loadQRCodeLibrary();

                qrReady =
                    typeof window.QRCode !== "undefined";

            } catch (qrError) {
                console.error(
                    "QR library could not load:",
                    qrError
                );
            }

            displayRecoveredTickets(
                data,
                bookingId,
                qrReady
            );

            if (qrReady) {
                showFindMessage(
                    "Success! Your issued tickets and QR codes are ready.",
                    "#39d98a"
                );

            } else {
                showFindMessage(
                    "Your ticket numbers were recovered, but QR codes could not load. Please check your internet connection and try again.",
                    "#ffb13b"
                );
            }

        } catch (error) {
            console.error("Ticket lookup failed:", error);

            showFindMessage(
                "Connection error. Please check your internet connection and try again.",
                "#ff5555"
            );

        } finally {
            lookupInProgress = false;

            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = "FIND MY TICKET →";
            }
        }
    });

    console.log("Secure Find My Ticket form initialized.");
})();