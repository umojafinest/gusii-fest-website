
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
// SUPABASE DATABASE CONNECTION
// ==========================================

if (
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
) {
    console.error("Missing Supabase environment variables.");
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
// M-PESA ENVIRONMENT
// ==========================================

const BASE_URL =
    process.env.MPESA_ENV === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";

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
            throw new Error("The regular flash sale has expired.");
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
// HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
    try {
        const { error } = await supabase
            .from("bookings")
            .select("booking_id")
            .limit(1);

        if (error) {
            throw error;
        }

        res.json({
            success: true,
            message: "GUSII FEST server is running!",
            database: "connected",
            environment: process.env.MPESA_ENV || "not_configured",
            flashSaleActive: isFlashSaleActive()
        });

    } catch (error) {
        console.error("Database health check failed:", error.message);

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
// GET DARAJA ACCESS TOKEN
// ==========================================

async function getAccessToken() {
    const response = await axios.get(
        `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
        {
            auth: {
                username: process.env.MPESA_CONSUMER_KEY,
                password: process.env.MPESA_CONSUMER_SECRET
            },
            timeout: 15000
        }
    );

    return response.data.access_token;
}

// ==========================================
// FORMAT KENYAN PHONE NUMBER
// ==========================================

function formatPhone(phone) {
    let number = String(phone || "").replace(/\s+/g, "");

    if (number.startsWith("+254")) {
        number = number.substring(1);
    } else if (number.startsWith("0")) {
        number = "254" + number.substring(1);
    }

    if (!/^254[17]\d{8}$/.test(number)) {
        throw new Error("Enter a valid Kenyan mobile number.");
    }

    return number;
}

// ==========================================
// GENERATE KENYAN TIMESTAMP
// ==========================================

function getTimestamp() {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    }).formatToParts(new Date());

    const values = {};

    for (const part of parts) {
        values[part.type] = part.value;
    }

    return (
        values.year +
        values.month +
        values.day +
        values.hour +
        values.minute +
        values.second
    );
}

// ==========================================
// START M-PESA SANDBOX PAYMENT
// ==========================================

app.post("/api/mpesa/stkpush", async (req, res) => {
    let bookingId = null;

    try {
        if (process.env.MPESA_ENV !== "sandbox") {
            return res.status(403).json({
                success: false,
                message: "Live payments are not enabled yet."
            });
        }

        const callbackURL = process.env.MPESA_CALLBACK_URL;

        if (
            !callbackURL ||
            !callbackURL.startsWith("https://") ||
            callbackURL.includes("your-public-https-address")
        ) {
            return res.status(400).json({
                success: false,
                message: "Configure a public HTTPS callback URL first."
            });
        }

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
                message: "Ticket quantity must be between 1 and 10."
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

      // TEMPORARY SANDBOX TEST PRICE
const testUnitPrice =
    process.env.MPESA_ENV === "sandbox" ? 1 : unitPrice;

const totalAmount = testUnitPrice * quantity;

        const shortcode = process.env.MPESA_SHORTCODE;
        const passkey = process.env.MPESA_PASSKEY;

        if (!shortcode || !passkey) {
            throw new Error("Missing M-Pesa configuration.");
        }

        const token = await getAccessToken();
        const timestamp = getTimestamp();

        const password = Buffer.from(
            shortcode + passkey + timestamp
        ).toString("base64");

        bookingId = "FEST-" + crypto.randomUUID();

        // SAVE BOOKING PERMANENTLY BEFORE PAYMENT REQUEST

        const booking = {
            booking_id: bookingId,
            name,
            phone,
            ticket,
            quantity,
           unit_price: testUnitPrice,
            amount: totalAmount,
            currency: "KES",
            environment: "sandbox",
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

        if (insertError) {
            throw insertError;
        }

        // SEND STK PUSH

        try {
            const response = await axios.post(
                `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
                {
                    BusinessShortCode: shortcode,
                    Password: password,
                    Timestamp: timestamp,
                    TransactionType: "CustomerPayBillOnline",
                    Amount: totalAmount,
                    PartyA: phone,
                    PartyB: shortcode,
                    PhoneNumber: phone,
                    CallBackURL: callbackURL,
                    AccountReference: "GUSIIFEST",
                    TransactionDesc: "Festival ticket payment"
                },
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json"
                    },
                    timeout: 30000
                }
            );

            const data = response.data;

            const { error: updateError } = await supabase
                .from("bookings")
                .update({
                    checkout_request_id:
                        data.CheckoutRequestID || null,

                    merchant_request_id:
                        data.MerchantRequestID || null,

                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", bookingId);

            if (updateError) {
                throw updateError;
            }

            res.json({
                success: true,
                message: "STK request accepted. Payment is not yet confirmed.",
                bookingId,
                ticket,
                quantity,
                unitPrice: testUnitPrice,
                amount: totalAmount,
                currency: "KES",
                checkoutRequestId: data.CheckoutRequestID,
                paymentStatus: "pending"
            });

        } catch (paymentError) {
            console.error(
                "STK request failed:",
                paymentError.response?.data || paymentError.message
            );

            await supabase
                .from("bookings")
                .update({
                    payment_status: "request_failed",
                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", bookingId);

            return res.status(502).json({
                success: false,
                message: "Payment request failed. Please try again.",
                bookingId
            });
        }

    } catch (error) {
        console.error("Booking error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to process booking. Please try again."
        });
    }
});

// ==========================================
// M-PESA CALLBACK
// ==========================================

app.post("/api/mpesa/callback", async (req, res) => {
    console.log("MPESA CALLBACK RECEIVED");
    try {
        const callback = req.body?.Body?.stkCallback;

        if (!callback || !callback.CheckoutRequestID) {
            return res.status(400).json({
                success: false,
                message: "Invalid callback data."
            });
        }

        const checkoutId = callback.CheckoutRequestID;
        const resultCode = Number(callback.ResultCode);

        const { data: booking, error: findError } = await supabase
            .from("bookings")
            .select("*")
            .eq("checkout_request_id", checkoutId)
            .maybeSingle();

        if (findError) {
            throw findError;
        }

        if (booking) {
            let paymentStatus;

            if (resultCode === 0) {
                paymentStatus = "callback_success_unverified";
            } else if (resultCode === 1032) {
                paymentStatus = "cancelled";
            } else if (resultCode === 1037) {
                paymentStatus = "timeout";
            } else {
                paymentStatus = "failed";
            }

            const metadata =
                callback.CallbackMetadata?.Item || [];

            const receipt = metadata.find(
                item => item.Name === "MpesaReceiptNumber"
            );

            const { error: updateError } = await supabase
                .from("bookings")
                .update({
                    payment_status: paymentStatus,

                    mpesa_receipt_number:
                        receipt?.Value || booking.mpesa_receipt_number,

                    callback_result_code: resultCode,

                    callback_description:
                        callback.ResultDesc || null,

                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", booking.booking_id);

            if (updateError) {
                throw updateError;
            }

            console.log("Booking updated:", booking.booking_id);
            console.log("Payment status:", paymentStatus);

        } else {
            console.log(
                "Callback received for unknown checkout:",
                checkoutId
            );
        }

        res.json({
            ResultCode: 0,
            ResultDesc: "Callback received"
        });

    } catch (error) {
        console.error("Callback processing error:", error.message);

        res.status(500).json({
            ResultCode: 1,
            ResultDesc: "Callback processing failed"
        });
    }
});

// ==========================================
// CHECK BOOKING PAYMENT STATUS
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

        if (error) {
            throw error;
        }

        if (!booking) {
            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        res.set("Cache-Control", "no-store");

        res.json({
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
        console.error("Booking lookup error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve booking."
        });
    }
});



// ==========================================
// START SERVER
// ==========================================

// ==========================================
// M-PESA STK PUSH PAYMENT VERIFICATION
// ==========================================


 // ==========================================
 // M-PESA VERIFICATION + AUTOMATIC TICKETS
 // ==========================================

app.post("/api/mpesa/verify", async (req, res) => {
    try {
        const { bookingId } = req.body;

        if (!bookingId) {
            return res.status(400).json({
                success: false,
                message: "Booking ID is required."
            });
        }

        // Find booking
        const { data: booking, error: findError } = await supabase
            .from("bookings")
            .select("*")
            .eq("booking_id", bookingId)
            .maybeSingle();

        if (findError) throw findError;

        if (!booking) {
            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        // Function to issue tickets safely
        async function issueTickets() {
    // Generate or retrieve tickets
    const { data: tickets, error } = await supabase
        .rpc("issue_booking_tickets", {
            p_booking_id: bookingId
        });

    if (error) throw error;

    const issuedTickets = tickets || [];

    // Confirm that all purchased tickets exist
    if (issuedTickets.length !== booking.quantity) {
        throw new Error(
            "Ticket count does not match booking quantity."
        );
    }

    // Update booking ticket status
    const { error: updateError } = await supabase
        .from("bookings")
        .update({
            ticket_status: "issued",
            updated_at: new Date().toISOString()
        })
        .eq("booking_id", bookingId)
        .eq("payment_status", "paid");

    if (updateError) throw updateError;

    console.log(
        "Tickets successfully issued:",
        bookingId,
        issuedTickets.length
    );

    return issuedTickets;
}

        // If already paid, ensure tickets exist
        if (booking.payment_status === "paid") {
            const tickets = await issueTickets();

            return res.json({
                success: true,
                paymentStatus: "paid",
                ticketCount: tickets.length,
                tickets: tickets.map(ticket => ({
                    ticketNumber: ticket.ticket_number
                })),
                message: "Payment verified and tickets available."
            });
        }

        if (!booking.checkout_request_id) {
            return res.status(400).json({
                success: false,
                message: "No M-Pesa checkout request found."
            });
        }

        // Safaricom configuration
        const shortcode = process.env.MPESA_SHORTCODE;
        const passkey = process.env.MPESA_PASSKEY;

        if (!shortcode || !passkey) {
            throw new Error("Missing M-Pesa configuration.");
        }

        const token = await getAccessToken();
        const timestamp = getTimestamp();

        const password = Buffer.from(
            shortcode + passkey + timestamp
        ).toString("base64");

        // Query Safaricom
        const queryResponse = await axios.post(
            `${BASE_URL}/mpesa/stkpushquery/v1/query`,
            {
                BusinessShortCode: shortcode,
                Password: password,
                Timestamp: timestamp,
                CheckoutRequestID: booking.checkout_request_id
            },
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                timeout: 30000
            }
        );

        const result = queryResponse.data;
        const resultCode = Number(result.ResultCode);

        console.log("STK QUERY RESULT:", result);

        // Only accept confirmed successful payments
        if (
            result.ResponseCode === "0" &&
            result.ResultCode !== undefined &&
            resultCode === 0
        ) {
            // Mark booking as paid
            const { error: updateError } = await supabase
                .from("bookings")
                .update({
                    payment_status: "paid",
                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", bookingId);

            if (updateError) throw updateError;

            // Automatically issue tickets
            const tickets = await issueTickets();

            console.log(
                "Tickets issued:",
                bookingId,
                tickets.length
            );

            return res.json({
                success: true,
                paymentStatus: "paid",
                ticketCount: tickets.length,
                tickets: tickets.map(ticket => ({
                    ticketNumber: ticket.ticket_number
                })),
                message: "Payment verified and tickets issued successfully."
            });
        }

        return res.json({
            success: true,
            paymentStatus: booking.payment_status,
            message: result.ResultDesc ||
                "Payment has not yet been confirmed.",
            safaricomResultCode: result.ResultCode ?? null
        });

    } catch (error) {
        console.error(
            "Payment verification error:",
            error.response?.data || error.message
        );

        return res.status(500).json({
            success: false,
            message: "Unable to verify payment or issue tickets."
        });
    }
});


app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log(" GUSII FEST PAYMENT SERVER");
    console.log("--------------------------------");
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${process.env.MPESA_ENV}`);
    console.log(`Flash sale active: ${isFlashSaleActive()}`);
    console.log("Database: Supabase");
    console.log("--------------------------------");
});
