/* ==========================================
   GUSII FEST - CHRISTMAS & NEW YEAR EDITION
========================================== */

const API_URL = "http://localhost:3000";
const festivalDate = new Date("2026-12-31T14:00:00+03:00");

const flashSaleExpiry = new Date("2026-12-26T00:00:00+03:00");

let selectedTicket = "";

// ==========================================
// 1. TICKET PRICES
// ==========================================

function isFlashSaleActive() {
    return new Date() < flashSaleExpiry;
}

function getTicketPrice(ticket) {
    switch (ticket.toLowerCase()) {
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
    return "KSh " + amount.toLocaleString("en-KE");
}

// ==========================================
// 2. FESTIVAL COUNTDOWN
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
            element.textContent = String(value).padStart(2, "0");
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
// 3. AUTOMATIC FLASH SALE EXPIRATION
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

        snowflake.textContent =
            Math.random() > 0.5 ? "❄" : "•";

        snowflake.style.left = Math.random() * 100 + "%";
        snowflake.style.fontSize = 8 + Math.random() * 15 + "px";
        snowflake.style.opacity = 0.3 + Math.random() * 0.6;
        snowflake.style.animationDuration =
            7 + Math.random() * 10 + "s";

        snowflake.style.animationDelay =
            -Math.random() * 15 + "s";

        container.appendChild(snowflake);
    }
}

createSnowfall();

// ==========================================
// 5. TICKET SELECTION
// ==========================================

function selectTicket(ticketType) {
    selectedTicket = ticketType;

    const unitPrice = getTicketPrice(ticketType);

    if (!unitPrice) return;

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

            <span class="section-label">
                GUSII FEST BOOKING
            </span>

            <h2 id="bookingTitle">
                GET YOUR <span>TICKET.</span>
            </h2>

            <p class="modal-description">
                Enter your details to book your festival tickets.
            </p>

            <div class="booking-summary">
                <span>SELECTED TICKET</span>
                <strong>${ticketType}</strong>

                <p>Price per ticket: ${formatPrice(unitPrice)}</p>

                <p id="bookingTotal">
                    Total: ${formatPrice(unitPrice)}
                </p>
            </div>

            <label for="ticketName">Full Name</label>

            <input
                type="text"
                id="ticketName"
                placeholder="Enter your full name"
                maxlength="100"
                autocomplete="name"
                required
            >

            <label for="ticketPhone">M-Pesa Phone Number</label>

            <input
                type="tel"
                id="ticketPhone"
                placeholder="07XXXXXXXX"
                maxlength="13"
                autocomplete="tel"
                required
            >

            <label for="ticketQuantity">Number of Tickets</label>

            <input
                type="number"
                id="ticketQuantity"
                value="1"
                min="1"
                max="10"
                required
            >

            <button class="modal-pay-button"
                    id="continueBooking">
                SEND M-PESA PROMPT →
            </button>

            <p class="secure-note">
                🔒 Sandbox mode: test payment only.
                No real ticket will be issued.
            </p>

            <p id="bookingMessage"
               class="booking-message"
               aria-live="polite"></p>

        </div>
    `;

    document.body.appendChild(modal);
    document.body.style.overflow = "hidden";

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

            const total = document.getElementById("bookingTotal");

            if (Number.isInteger(quantity) &&
                quantity >= 1 && quantity <= 10) {
                total.textContent =
                    "Total: " + formatPrice(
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
// 6. CLOSE BOOKING POPUP
// ==========================================

function closeTicketModal() {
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
// 7. VALIDATE AND SUBMIT BOOKING
// ==========================================

async function validateBooking() {
    const name = document.getElementById("ticketName").value.trim();

    const phone = document.getElementById("ticketPhone")
        .value.trim().replace(/\s+/g, "");

    const quantity = Number(
        document.getElementById("ticketQuantity").value
    );

    const message = document.getElementById("bookingMessage");
    const button = document.getElementById("continueBooking");

    const phonePattern = /^(?:\+254|254|0)[17]\d{8}$/;

    if (name.length < 2) {
        message.textContent = "Please enter your full name.";
        message.style.color = "#ff5555";
        return;
    }

    if (!phonePattern.test(phone)) {
        message.textContent = "Enter a valid Kenyan M-Pesa number.";
        message.style.color = "#ff5555";
        return;
    }

    if (!Number.isInteger(quantity) ||
        quantity < 1 || quantity > 10) {
        message.textContent = "Select between 1 and 10 tickets.";
        message.style.color = "#ff5555";
        return;
    }

    button.disabled = true;
    button.textContent = "CONNECTING TO M-PESA...";

    message.style.color = "#ffb13b";
    message.textContent = "Connecting to the payment service...";

    try {
        const response = await fetch(
            API_URL + "/api/mpesa/stkpush",
            {
                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    name: name,
                    phone: phone,
                    ticket: selectedTicket,
                    quantity: quantity
                })
            }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || "Booking request failed."
            );
        }

        message.style.color = "#ffb13b";

        message.textContent =
            "Booking request accepted. Reference: " +
            result.bookingId +
            ". Payment is not yet confirmed.";

        button.textContent = "REQUEST ACCEPTED";

    } catch (error) {
        message.style.color = "#ff5555";

        message.textContent =
            error.message || "Unable to connect to the booking server.";

        button.disabled = false;
        button.textContent = "TRY AGAIN →";
    }
}

// ==========================================
// 8. SMOOTH SCROLLING
// ==========================================

document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener("click", function(event) {
        const target = document.querySelector(
            this.getAttribute("href")
        );

        if (target) {
            event.preventDefault();

            target.scrollIntoView({
                behavior: "smooth"
            });
        }
    });
});

// ==========================================
// 9. WEBSITE READY
// ==========================================

console.log("GUSII FEST 1.0 loaded successfully!");
console.log("Christmas and New Year edition active.");
console.log("Festival countdown initialized.");
console.log("Ticket booking initialized.");