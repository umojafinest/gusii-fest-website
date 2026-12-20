
/* ==========================================
   GUSII FEST - CHRISTMAS & NEW YEAR EDITION
   MEGAPAY PAYMENT INTEGRATION
========================================== */

const API_URL = window.location.origin;

const festivalDate = new Date("2026-12-31T14:00:00+03:00");
const flashSaleExpiry = new Date("2026-12-26T00:00:00+03:00");

let selectedTicket = "";
let bookingInProgress = false;
let verificationTimer = null;
let currentBookingId = null;
let currentBookingAccessToken = "";
let requestOutcomeUnknown = false;

// ==========================================
// 0. RESTORE SAVED BOOKING
// ==========================================

try {
    currentBookingId =
        sessionStorage.getItem("gusiiFestBookingId") || null;

    currentBookingAccessToken =
        sessionStorage.getItem("gusiiFestBookingAccessToken") || "";

    requestOutcomeUnknown =
        sessionStorage.getItem("gusiiFestRequestUncertain") === "true";
} catch (error) {
    console.warn("Unable to restore booking session:", error);
}

function saveBookingCredentials(bookingId, accessToken) {
    currentBookingId = bookingId;
    currentBookingAccessToken = accessToken;

    try {
        sessionStorage.setItem("gusiiFestBookingId", bookingId);
        sessionStorage.setItem(
            "gusiiFestBookingAccessToken",
            accessToken
        );
        sessionStorage.removeItem("gusiiFestRequestUncertain");
    } catch (error) {
        console.error("Unable to save booking credentials:", error);
    }
}

function clearBookingCredentials() {
    currentBookingId = null;
    currentBookingAccessToken = "";
    requestOutcomeUnknown = false;

    try {
        sessionStorage.removeItem("gusiiFestBookingId");
        sessionStorage.removeItem("gusiiFestBookingAccessToken");
        sessionStorage.removeItem("gusiiFestRequestUncertain");
    } catch (error) {
        console.warn("Unable to clear booking session:", error);
    }
}

// ==========================================
// 1. TICKET PRICES
// ==========================================

function isFlashSaleActive() {
    return new Date() < flashSaleExpiry;
}


function getTicketPrice(ticket) {
    switch (ticket.toLowerCase()) {
        case "regular":
            return isFlashSaleActive() ? 1 : 1000;
        case "vip":
            return 2500;
        case "vvip":
            return 3500;
        default:
            return 0;
    }
}


function formatPrice(amount) {
    return "KSh " + amount.toLocaleString("en-KE");
}

// ==========================================
// 2. FESTIVAL COUNTDOWN
// ==========================================

function updateTimer(target, prefix = "") {
    const distance = Math.max(0, target.getTime() - Date.now());

    const values = {
        days: Math.floor(distance / 86400000),
        hours: Math.floor((distance / 3600000) % 24),
        minutes: Math.floor((distance / 60000) % 60),
        seconds: Math.floor((distance / 1000) % 60)
    };

    Object.entries(values).forEach(([key, value]) => {
        const element = document.getElementById(prefix + key);

        if (element) {
            element.textContent = String(value).padStart(2, "0");
        }
    });
}

function updateCountdowns() {
    updateTimer(festivalDate);
    updateTimer(flashSaleExpiry, "sale-");

    if (Date.now() >= festivalDate.getTime()) {
        const heading = document.querySelector(".countdown-section h2");

        if (heading) {
            heading.textContent = "FESTIVAL START TIME REACHED";
        }
    }
}

updateCountdowns();
setInterval(updateCountdowns, 1000);

// ==========================================
// 3. FLASH SALE
// ==========================================

function updateTicketPrices() {
    const regularPrice = document.getElementById("regular-price");
    const originalPrice = document.getElementById("regular-original");
    const saleExpiry = document.getElementById("sale-expiry");
    const saleSection = document.getElementById("flash-sale");

    const saleTag = document.querySelector(
        ".ticket-card .popular-tag"
    );

    if (regularPrice) {
        regularPrice.textContent = formatPrice(
            getTicketPrice("Regular")
        );
    }

    if (!isFlashSaleActive()) {
        if (originalPrice) originalPrice.style.display = "none";
        if (saleExpiry) saleExpiry.style.display = "none";
        if (saleSection) saleSection.style.display = "none";

        if (saleTag && saleTag.textContent.includes("FLASH")) {
            saleTag.style.display = "none";
        }
    }
}

updateTicketPrices();
setInterval(updateTicketPrices, 1000);

// ==========================================
// 4. CHRISTMAS SNOWFALL
// ==========================================

function createSnowfall() {
    const container = document.querySelector(".snow-container");

    if (!container) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
    }

    container.replaceChildren();

    for (let i = 0; i < 45; i++) {
        const snowflake = document.createElement("span");

        snowflake.className = "snowflake";
        snowflake.textContent = Math.random() > 0.5 ? "❄" : "•";

        snowflake.style.left = Math.random() * 100 + "%";
        snowflake.style.fontSize = 8 + Math.random() * 15 + "px";
        snowflake.style.opacity = 0.3 + Math.random() * 0.6;
        snowflake.style.animationDuration = 7 + Math.random() * 10 + "s";
        snowflake.style.animationDelay = -Math.random() * 15 + "s";

        container.appendChild(snowflake);
    }
}

createSnowfall();

// ==========================================
// 5. BOOKING MESSAGE
// ==========================================

function showBookingMessage(message, color = "#ffb13b") {
    const element = document.getElementById("bookingMessage");

    if (!element) return;

    element.style.color = color;
    element.textContent = message;
}

// ==========================================
// 6. TICKET SELECTION
// ==========================================

function selectTicket(ticketType) {
    if (bookingInProgress) return;

    if (currentBookingId || requestOutcomeUnknown) {
        alert(
            "You have an existing booking that needs attention. " +
            "Please check its status or contact festival support before making another booking."
        );
        return;
    }

    const unitPrice = getTicketPrice(ticketType);

    if (!unitPrice) return;

    selectedTicket = ticketType;

    const oldModal = document.getElementById("ticketModal");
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

            <button class="modal-pay-button" id="continueBooking">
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

    document.getElementById("selectedTicketName").textContent =
        ticketType;

    document.getElementById("closeModal").onclick = closeTicketModal;

    modal.addEventListener("click", function(event) {
        if (event.target === modal) {
            closeTicketModal();
        }
    });

    document.getElementById("ticketQuantity")
        .addEventListener("input", function() {
            const quantity = Number(this.value);
            const total = document.getElementById("bookingTotal");

            if (
                Number.isInteger(quantity) &&
                quantity >= 1 &&
                quantity <= 10
            ) {
                total.textContent = "Total: " + formatPrice(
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
// 6B. VALIDATE AND START BOOKING
// ==========================================

async function validateBooking() {
    const button = document.getElementById("continueBooking");
    const nameInput = document.getElementById("ticketName");
    const phoneInput = document.getElementById("ticketPhone");
    const quantityInput = document.getElementById("ticketQuantity");

    if (!button || bookingInProgress) return;

    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim().replace(/\s/g, "");
    const quantity = Number(quantityInput.value);

    if (!name || name.length > 100) {
        showBookingMessage("Please enter your full name.", "#ff5555");
        nameInput.focus();
        return;
    }

    if (!/^(?:\+254|254|0)[17]\d{8}$/.test(phone)) {
        showBookingMessage(
            "Please enter a valid Kenyan M-Pesa number.",
            "#ff5555"
        );
        phoneInput.focus();
        return;
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        showBookingMessage(
            "Please select between 1 and 10 tickets.",
            "#ff5555"
        );
        quantityInput.focus();
        return;
    }

    if (!selectedTicket) {
        showBookingMessage("Please select a ticket first.", "#ff5555");
        return;
    }

    bookingInProgress = true;
    button.disabled = true;
    button.textContent = "PROCESSING BOOKING...";

    showBookingMessage("Preparing your secure booking. Please wait.");

    try {
        const response = await fetch(API_URL + "/api/mpesa/stkpush", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                name,
                phone,
                ticket: selectedTicket,
                quantity
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            if (result.bookingId) {
                if (result.bookingAccessToken) {
                    saveBookingCredentials(
                        result.bookingId,
                        result.bookingAccessToken
                    );
                } else {
                    currentBookingId = result.bookingId;
                }

                requestOutcomeUnknown = true;

                try {
                    sessionStorage.setItem(
                        "gusiiFestRequestUncertain",
                        "true"
                    );
                } catch (error) {
                    console.warn("Unable to save uncertain request:", error);
                }

                showBookingMessage(
                    "Your payment request has an uncertain status. " +
                    "Reference: " + result.bookingId +
                    ". Do not try another payment. Contact festival support.",
                    "#ff5555"
                );

                button.textContent = "CONTACT SUPPORT";
                button.disabled = true;
                bookingInProgress = false;
                return;
            }

            showBookingMessage(
                result.message || "Unable to start your booking.",
                "#ff5555"
            );

            button.textContent = "SEND M-PESA PROMPT →";
            button.disabled = false;
            bookingInProgress = false;
            return;
        }

        if (!result.bookingId || !result.bookingAccessToken) {
            requestOutcomeUnknown = true;

            try {
                sessionStorage.setItem(
                    "gusiiFestRequestUncertain",
                    "true"
                );
            } catch (error) {
                console.warn("Unable to save request state:", error);
            }

            showBookingMessage(
                "The server response is incomplete. Do not submit another payment. Contact support.",
                "#ff5555"
            );

            button.textContent = "CONTACT SUPPORT";
            button.disabled = true;
            bookingInProgress = false;
            return;
        }

        saveBookingCredentials(
            result.bookingId,
            result.bookingAccessToken
        );

        showBookingMessage(
            "M-Pesa prompt sent. Enter your PIN to complete payment."
        );

        button.textContent = "WAITING FOR PAYMENT...";

        await verifyPayment(currentBookingId, 0);

    } catch (error) {
        console.error("Booking request failed:", error);

        requestOutcomeUnknown = true;

        try {
            sessionStorage.setItem(
                "gusiiFestRequestUncertain",
                "true"
            );
        } catch (storageError) {
            console.warn("Unable to save request state:", storageError);
        }

        showBookingMessage(
            "We could not confirm whether your booking request reached the server. " +
            "Do not submit another payment. Contact festival support.",
            "#ff5555"
        );

        button.textContent = "CONTACT SUPPORT";
        button.disabled = true;
        bookingInProgress = false;
    }
}

// ==========================================
// 7. CLOSE BOOKING POPUP
// ==========================================

function closeTicketModal() {
    if (bookingInProgress) {
        showBookingMessage(
            "Please wait while your booking is being processed."
        );
        return;
    }

    if (verificationTimer) {
        clearTimeout(verificationTimer);
        verificationTimer = null;
    }

    const modal = document.getElementById("ticketModal");

    if (modal) modal.remove();

    document.body.style.overflow = "";
}

document.addEventListener("keydown", function(event) {
    if (event.key === "Escape") {
        closeTicketModal();
    }
});

// ==========================================
// 8. DISPLAY ISSUED TICKETS
// ==========================================

function displayTickets(tickets) {
    const container = document.getElementById("ticketResults");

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

        const ticketCard = document.createElement("div");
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
// 9. VERIFY MEGAPAY PAYMENT
// ==========================================

async function verifyPayment(bookingId, attempt = 0) {
    const button = document.getElementById("continueBooking");

    if (!button || !document.getElementById("ticketModal")) {
        return;
    }

    if (!currentBookingAccessToken || !bookingId) {
        showBookingMessage(
            "Secure booking credentials are missing. Contact support.",
            "#ff5555"
        );

        bookingInProgress = false;
        button.disabled = true;
        return;
    }

    const maxAttempts = 20;

    try {
        showBookingMessage("Checking payment status... Please wait.");

        const response = await fetch(API_URL + "/api/mpesa/verify", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                bookingId,
                bookingAccessToken: currentBookingAccessToken
            })
        });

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

        // Stop retrying on definitive client/authentication errors.
        if (
            response.status === 400 ||
            response.status === 401 ||
            response.status === 403 ||
            response.status === 404 ||
            response.status === 409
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
                ". Check your payment status before booking again."
            );

            button.textContent = "CHECK PAYMENT STATUS";
            button.disabled = false;
            bookingInProgress = false;

            button.onclick = function() {
                button.disabled = true;
                bookingInProgress = true;
                verifyPayment(bookingId, 0);
            };

            return;
        }

        showBookingMessage(
            "Waiting for payment confirmation. Reference: " + bookingId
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
            button.disabled = true;
            bookingInProgress = true;
            verifyPayment(bookingId, 0);
        };
    }
}

// ==========================================
// 10. RESTORE PENDING BOOKING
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

            <button class="modal-pay-button" id="continueBooking">
                CHECK PAYMENT STATUS
            </button>

            <div id="ticketResults"></div>
        </div>
    `;

    document.body.appendChild(modal);
    document.body.style.overflow = "hidden";

    document.getElementById("recoveryBookingId").textContent =
        currentBookingId;

    document.getElementById("closeModal").onclick =
        closeTicketModal;

    modal.addEventListener("click", function(event) {
        if (event.target === modal) {
            closeTicketModal();
        }
    });

    document.getElementById("continueBooking").onclick = function() {
        if (bookingInProgress) return;

        bookingInProgress = true;
        this.disabled = true;
        this.textContent = "VERIFYING PAYMENT...";

        verifyPayment(currentBookingId, 0);
    };
}

function restorePendingBooking() {
    const hasSavedBooking =
        currentBookingId && currentBookingAccessToken;

    if (hasSavedBooking) {
        const recovery = document.createElement("div");

        recovery.id = "bookingRecovery";

        recovery.style.cssText = `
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
        title.textContent = "Pending Gusii Fest Booking";

        const message = document.createElement("p");
        message.textContent =
            "A saved booking was found. You can resume payment verification.";

        const resumeButton = document.createElement("button");
        resumeButton.textContent = "CHECK PAYMENT STATUS";

        const closeButton = document.createElement("button");
        closeButton.textContent = "CLOSE";

        recovery.appendChild(title);
        recovery.appendChild(message);
        recovery.appendChild(resumeButton);
        recovery.appendChild(closeButton);

        document.body.appendChild(recovery);

        resumeButton.onclick = function() {
            recovery.remove();
            openRecoveryModal();
        };

        closeButton.onclick = function() {
            recovery.remove();
        };

        return;
    }

    if (requestOutcomeUnknown) {
        const warning = document.createElement("div");

        warning.id = "bookingRecovery";

        warning.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            z-index: 99999;
            background: #111827;
            color: white;
            padding: 18px;
            border: 1px solid #ff5555;
            border-radius: 12px;
            max-width: 320px;
        `;

        const title = document.createElement("strong");
        title.textContent = "Booking Needs Assistance";

        const message = document.createElement("p");
        message.textContent =
            "A previous payment request could not be confirmed. " +
            "Please contact festival support before trying again.";

        warning.appendChild(title);
        warning.appendChild(message);

        document.body.appendChild(warning);
    }
}

// ==========================================
// 11. SMOOTH SCROLLING
// ==========================================

document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener("click", function(event) {
        const href = this.getAttribute("href");

        if (!href || href === "#") return;

        const target = document.getElementById(href.slice(1));

        if (target) {
            event.preventDefault();

            target.scrollIntoView({
                behavior: "smooth"
            });
        }
    });
});

// ==========================================
// 12. WEBSITE READY
// ==========================================

restorePendingBooking();

console.log("GUSII FEST 1.0 loaded successfully!");
console.log("MegaPay frontend initialized.");
console.log("Festival countdown initialized.");
console.log("Ticket booking initialized.");
