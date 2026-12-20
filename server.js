require("dotenv").config();

const express = require("express");
const cors = require("cors");
const axios = require("axios");
const crypto = require("crypto");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;

// ==========================================
// SUPABASE CONNECTION
// ==========================================

if (
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
) {
    console.error("Missing Supabase credentials.");
    process.exit(1);
}

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
        auth: {
            autoRefreshToken: false,
            persistSession: false
        }
    }
);

// ==========================================
// MEGAPAY CONFIGURATION
// ==========================================

const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY;
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL;

const LIVE_ENABLED =
    process.env.MEGAPAY_LIVE_ENABLED === "true";

const MEGAPAY_BASE_URL =
    "https://megapay.co.ke/backend/v1";

// ==========================================
// TICKET PRICES
// ==========================================

const TICKET_PRICES = {
    regular: 1000,
    flashsale: 700,
    vip: 2500,
    vvip: 3500
};

const FLASH_SALE_EXPIRY =
    new Date("2026-12-26T00:00:00+03:00");

function isFlashSaleActive() {
    return new Date() < FLASH_SALE_EXPIRY;
}

function normalizeTicket(ticket) {
    return String(ticket || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
}

function getTicketPrice(ticket) {
    const type = normalizeTicket(ticket);

    if (
        type === "flashsale" ||
        type === "regularflashsale" ||
        type === "flashsaleregular"
    ) {
        if (!isFlashSaleActive()) {
            throw new Error("Flash sale has expired.");
        }

        return TICKET_PRICES.flashsale;
    }

    if (type === "regular") {
        return isFlashSaleActive()
            ? TICKET_PRICES.flashsale
            : TICKET_PRICES.regular;
    }

    if (type === "vip") {
        return TICKET_PRICES.vip;
    }

    if (type === "vvip") {
        return TICKET_PRICES.vvip;
    }

    throw new Error("Invalid ticket type.");
}

// ==========================================
// FORMAT PHONE NUMBER
// ==========================================

function formatPhone(phone) {
    let number = String(phone || "")
        .replace(/\s+/g, "");

    if (number.startsWith("+254")) {
        number = number.substring(1);
    } else if (number.startsWith("0")) {
        number = "254" + number.substring(1);
    }

    if (!/^254[17]\d{8}$/.test(number)) {
        throw new Error("Enter a valid Kenyan phone number.");
    }

    return number;
}

// ==========================================
// CHECK MEGAPAY CONFIGURATION
// ==========================================

function checkMegaPayConfig() {
    if (!MEGAPAY_API_KEY || !MEGAPAY_EMAIL) {
        throw new Error("MegaPay credentials are missing.");
    }
}

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
    try {
        const { error } = await supabase
            .from("bookings")
            .select("booking_id")
            .limit(1);

        if (error) throw error;

        res.json({
            success: true,
            message: "GUSII FEST server is running!",
            database: "connected",
            paymentProvider: "MegaPay",
            livePaymentsEnabled: LIVE_ENABLED,
            flashSaleActive: isFlashSaleActive()
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Database connection failed."
        });
    }
});

// ==========================================
// PUBLIC TICKET PRICES
// ==========================================

app.get("/api/ticket-prices", (req, res) => {
    res.json({
        success: true,
        currency: "KES",
        flashSaleActive: isFlashSaleActive(),
        flashSaleExpiry: FLASH_SALE_EXPIRY.toISOString(),

        regular: isFlashSaleActive() ? 700 : 1000,
        regularOriginal: 1000,
        vip: 2500,
        vvip: 3500
    });
});

// ==========================================
// START MEGAPAY PAYMENT
// ==========================================

app.post("/api/mpesa/stkpush", async (req, res) => {
    let bookingId = null;

    try {
        // Prevent accidental live payments
        if (!LIVE_ENABLED) {
            return res.status(403).json({
                success: false,
                message: "Live payments are currently disabled."
            });
        }

        checkMegaPayConfig();

        const name = String(req.body.name || "").trim();
        const ticket = String(req.body.ticket || "").trim();
        const quantity = Number(req.body.quantity || 1);

        if (!name || name.length > 100) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid customer name."
            });
        }

        if (
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 10
        ) {
            return res.status(400).json({
                success: false,
                message: "Quantity must be between 1 and 10."
            });
        }

        let phone;
        let unitPrice;

        try {
            phone = formatPhone(req.body.phone);
            unitPrice = getTicketPrice(ticket);

        } catch (error) {
            return res.status(400).json({
                success: false,
                message: error.message
            });
        }

        const totalAmount = unitPrice * quantity;

        bookingId = "FEST-" + crypto.randomUUID();

        // Save booking before requesting payment

        const booking = {
            booking_id: bookingId,
            name: name,
            phone: phone,
            ticket: ticket,
            quantity: quantity,
            unit_price: unitPrice,
            amount: totalAmount,
            currency: "KES",
            environment: "production",
            payment_status: "pending",
            ticket_status: "not_issued",
            checkout_request_id: null,
            merchant_request_id: null,
            mpesa_receipt_number: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        const { error: insertError } = await supabase
            .from("bookings")
            .insert(booking);

        if (insertError) throw insertError;

        // Send STK request to MegaPay

        try {
            const response = await axios.post(
                `${MEGAPAY_BASE_URL}/initiatestk`,
                {
                    api_key: MEGAPAY_API_KEY,
                    email: MEGAPAY_EMAIL,
                    amount: totalAmount,
                    msisdn: phone,
                    reference: bookingId
                },
                {
                    headers: {
                        "Content-Type": "application/json"
                    },
                    timeout: 30000
                }
            );

            const data = response.data;

            if (
                String(data.success) !== "200" ||
                !data.transaction_request_id
            ) {
                throw new Error(
                    data.message || "MegaPay rejected the request."
                );
            }

            const { error: updateError } = await supabase
                .from("bookings")
                .update({
                    checkout_request_id:
                        String(data.transaction_request_id),

                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", bookingId);

            if (updateError) throw updateError;

            return res.json({
                success: true,
                message: "STK request sent. Enter your M-Pesa PIN.",

                bookingId: bookingId,
                ticket: ticket,
                quantity: quantity,
                unitPrice: unitPrice,
                amount: totalAmount,
                currency: "KES",

                checkoutRequestId:
                    data.transaction_request_id,

                paymentStatus: "pending"
            });

        } catch (paymentError) {

            console.error(
                "MegaPay request failed for booking:",
                bookingId
            );

            await supabase
                .from("bookings")
                .update({
                    payment_status: "request_uncertain",
                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", bookingId);

            return res.status(502).json({
                success: false,
                message:
                    "Payment request could not be confirmed. Do not retry immediately.",
                bookingId: bookingId
            });
        }

    } catch (error) {

        console.error("Booking error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to process booking."
        });
    }
});

// ==========================================
// AUTOMATIC TICKET GENERATION
// ==========================================

async function issueTickets(booking) {

    const { data: tickets, error } = await supabase
        .rpc("issue_booking_tickets", {
            p_booking_id: booking.booking_id
        });

    if (error) throw error;

    const issuedTickets = tickets || [];

    if (issuedTickets.length !== booking.quantity) {
        throw new Error("Ticket count mismatch.");
    }

    const { error: updateError } = await supabase
        .from("bookings")
        .update({
            ticket_status: "issued",
            updated_at: new Date().toISOString()
        })
        .eq("booking_id", booking.booking_id)
        .eq("payment_status", "paid");

    if (updateError) throw updateError;

    return issuedTickets.map(ticket => ({
        ticketNumber: ticket.ticket_number
    }));
}

// ==========================================
// VERIFY MEGAPAY PAYMENT
// ==========================================

app.post("/api/mpesa/verify", async (req, res) => {
    try {
        const bookingId = req.body.bookingId;

        if (!bookingId) {
            return res.status(400).json({
                success: false,
                message: "Booking ID is required."
            });
        }

        const { data: booking, error } = await supabase
            .from("bookings")
            .select("*")
            .eq("booking_id", bookingId)
            .maybeSingle();

        if (error) throw error;

        if (!booking) {
            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        // Only previously verified payments can
        // receive tickets without another query.

        if (booking.payment_status === "paid") {

            const tickets = await issueTickets(booking);

            return res.json({
                success: true,
                paymentStatus: "paid",
                ticketCount: tickets.length,
                tickets: tickets,
                message: "Payment verified. Tickets issued."
            });
        }

        if (!booking.checkout_request_id) {
            return res.status(400).json({
                success: false,
                message: "Payment request ID is missing."
            });
        }

        checkMegaPayConfig();

        // Query MegaPay directly

        const response = await axios.post(
            `${MEGAPAY_BASE_URL}/transactionstatus`,
            {
                api_key: MEGAPAY_API_KEY,
                email: MEGAPAY_EMAIL,

                transaction_request_id:
                    booking.checkout_request_id
            },
            {
                headers: {
                    "Content-Type": "application/json"
                },
                timeout: 30000
            }
        );

        const result = response.data;

        const completed =
            String(result.ResultCode) === "200" &&
            String(result.TransactionStatus).toLowerCase()
                === "completed" &&
            String(result.TransactionCode) === "0";

        if (!completed) {
            return res.json({
                success: true,
                paymentStatus: "pending",
                message: "Payment has not been confirmed."
            });
        }

        // Verify amount, reference, phone and receipt

        const correctAmount =
            Number(result.TransactionAmount) ===
            Number(booking.amount);

        const correctReference =
            String(result.TransactionReference) ===
            String(booking.booking_id);

        let correctPhone = false;

        try {
            correctPhone =
                formatPhone(result.Msisdn) === booking.phone;
        } catch (error) {
            correctPhone = false;
        }

        const receipt =
            String(result.TransactionReceipt || "").trim();

        if (
            !correctAmount ||
            !correctReference ||
            !correctPhone ||
            !receipt
        ) {
            return res.status(409).json({
                success: false,
                paymentStatus: "unverified",
                message: "Payment details do not match."
            });
        }

        // Mark as paid only after verification

        const { error: updateError } = await supabase
            .from("bookings")
            .update({
                payment_status: "paid",
                mpesa_receipt_number: receipt,
                callback_result_code: 0,
                callback_description: "Verified by MegaPay",
                updated_at: new Date().toISOString()
            })
            .eq("booking_id", bookingId);

        if (updateError) throw updateError;

        // Generate tickets automatically

        const tickets = await issueTickets(booking);

        return res.json({
            success: true,
            paymentStatus: "paid",
            ticketCount: tickets.length,
            tickets: tickets,
            message: "Payment verified. Tickets issued successfully."
        });

    } catch (error) {

        console.error(
            "Payment verification failed:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message: "Unable to verify payment."
        });
    }
});

// ==========================================
// CHECK BOOKING STATUS
// ==========================================

app.get("/api/bookings/:bookingId", async (req, res) => {
    try {
        const { data: booking, error } = await supabase
            .from("bookings")
            .select(`
                booking_id,
                ticket,
                quantity,
                unit_price,
                amount,
                currency,
                payment_status,
                ticket_status
            `)
            .eq("booking_id", req.params.bookingId)
            .maybeSingle();

        if (error) throw error;

        if (!booking) {
            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        res.set("Cache-Control", "no-store");

        return res.json({
            success: true,

            booking: {
                bookingId: booking.booking_id,
                ticket: booking.ticket,
                quantity: booking.quantity,
                unitPrice: booking.unit_price,
                amount: booking.amount,
                currency: booking.currency,
                paymentStatus: booking.payment_status,
                ticketStatus: booking.ticket_status
            }
        });

    } catch (error) {

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve booking."
        });
    }
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {

    console.log("--------------------------------");
    console.log(" GUSII FEST PAYMENT SERVER");
    console.log("--------------------------------");
    console.log(`Server running on port ${PORT}`);
    console.log("Payment provider: MegaPay");
    console.log("Database: Supabase");
    console.log(`Live payments enabled: ${LIVE_ENABLED}`);
    console.log(`Flash sale active: ${isFlashSaleActive()}`);
    console.log("--------------------------------");

});