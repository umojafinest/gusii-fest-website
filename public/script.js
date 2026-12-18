
/* ==========================================
   GUSII FEST - WEBSITE JAVASCRIPT
========================================== */

// ==========================================
// 1. FESTIVAL COUNTDOWN
// ==========================================

const festivalDate = null;

function updateCountdown() {
    if (!festivalDate) return;

    const now = new Date().getTime();
    const distance = festivalDate.getTime() - now;

    if (distance <= 0) {
        const heading = document.querySelector(".countdown-section h2");

        if (heading) heading.textContent = "THE FESTIVAL IS HERE!";

        ["days", "hours", "minutes", "seconds"].forEach(id => {
            const element = document.getElementById(id);
            if (element) element.textContent = "00";
        });

        return;
    }

    document.getElementById("days").textContent =
        Math.floor(distance / (1000 * 60 * 60 * 24));

    document.getElementById("hours").textContent =
        Math.floor((distance / (1000 * 60 * 60)) % 24);

    document.getElementById("minutes").textContent =
        Math.floor((distance / (1000 * 60)) % 60);

    document.getElementById("seconds").textContent =
        Math.floor((distance / 1000) % 60);
}

updateCountdown();
setInterval(updateCountdown, 1000);


// ==========================================
// 2. TICKET SELECTION
// ==========================================

let selectedTicket = "";

function selectTicket(ticketType) {
    selectedTicket = ticketType;

    const oldModal = document.getElementById("ticketModal");
    if (oldModal) oldModal.remove();

    const modal = document.createElement("div");

    modal.id = "ticketModal";
    modal.className = "ticket-modal";

    modal.innerHTML = `
        <div class="ticket-modal-content">

            <button class="close-modal" id="closeModal">
                &times;
            </button>

            <span class="section-label">GUSII FEST BOOKING</span>

            <h2>GET YOUR <span>TICKET.</span></h2>

            <p class="modal-description">
                You selected a ${ticketType} ticket.
                Enter your details to continue.
            </p>

            <div class="booking-summary">
                <span>SELECTED TICKET</span>
                <strong>${ticketType}</strong>
            </div>

            <label for="ticketName">Full Name</label>

            <input
                type="text"
                id="ticketName"
                placeholder="Enter your full name"
                maxlength="100"
                required
            >

            <label for="ticketPhone">M-Pesa Phone Number</label>

            <input
                type="tel"
                id="ticketPhone"
                placeholder="07XXXXXXXX"
                maxlength="13"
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

            <button class="modal-pay-button" id="continueBooking">
                SEND M-PESA PROMPT →
            </button>

            <p class="secure-note">
                🔒 Sandbox test payment: KSh 1.
                No real festival ticket will be issued.
            </p>

            <p id="bookingMessage" class="booking-message"></p>

        </div>
    `;

    document.body.appendChild(modal);
    document.body.style.overflow = "hidden";

    document.getElementById("closeModal").onclick = closeTicketModal;

    modal.addEventListener("click", function(event) {
        if (event.target === modal) {
            closeTicketModal();
        }
    });

    document.getElementById("continueBooking").onclick = validateBooking;
}


// ==========================================
// 3. CLOSE TICKET POPUP
// ==========================================

function closeTicketModal() {
    const modal = document.getElementById("ticketModal");

    if (modal) modal.remove();

    document.body.style.overflow = "";
}


// ==========================================
// 4. VALIDATE AND SUBMIT BOOKING
// ==========================================

async function validateBooking() {
    const name = document.getElementById("ticketName").value.trim();
    const phone = document.getElementById("ticketPhone").value.trim();

    const quantity = Number(
        document.getElementById("ticketQuantity").value
    );

    const message = document.getElementById("bookingMessage");
    const button = document.getElementById("continueBooking");

    const phonePattern = /^(?:\+254|254|0)7\d{8}$/;

    if (name.length < 2) {
        message.textContent = "Please enter your full name.";
        message.style.color = "#ff5555";
        return;
    }

    if (!phonePattern.test(phone)) {
        message.textContent =
            "Please enter a valid Kenyan M-Pesa number.";
        message.style.color = "#ff5555";
        return;
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        message.textContent =
            "Please select between 1 and 10 tickets.";
        message.style.color = "#ff5555";
        return;
    }

    button.disabled = true;
    button.textContent = "CONNECTING TO M-PESA...";

    message.style.color = "#ffb13b";
    message.textContent =
        "Please wait while we contact the payment service...";

    try {
        const response = await fetch(
    "/api/mpesa/stkpush",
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

        console.log("Booking response:", result);

        message.style.color = "#ffb13b";

        if (result.bookingId) {
            message.textContent =
                "Booking request accepted! Your reference is: " +
                result.bookingId +
                ". Payment is NOT yet confirmed.";
        } else {
            message.textContent =
                "Booking request accepted. Payment is NOT yet confirmed.";
        }

        button.textContent = "REQUEST ACCEPTED";

    } catch (error) {
        console.error("Booking error:", error);

        message.style.color = "#ff5555";
        message.textContent =
            error.message || "Unable to connect to the booking server.";

        button.disabled = false;
        button.textContent = "TRY AGAIN →";
    }
}


// ==========================================
// 5. SCROLL TO TICKETS
// ==========================================

document.querySelectorAll('a[href="#tickets"]').forEach(link => {
    link.addEventListener("click", function() {
        const tickets = document.getElementById("tickets");

        if (tickets) {
            tickets.scrollIntoView({
                behavior: "smooth"
            });
        }
    });
});


// ==========================================
// 6. WELCOME MESSAGE
// ==========================================

console.log("GUSII FEST website loaded successfully!");
console.log("Booking connection initialized.");
