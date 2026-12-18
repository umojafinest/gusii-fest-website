
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();

app.use(cors());
app.use(express.json());
// Serve GUSII FEST website files
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;

const BASE_URL =
    process.env.MPESA_ENV === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";

// ==========================================
// BOOKING STORAGE
// ==========================================

const DATA_FOLDER = path.join(require("os").tmpdir(), "gusii-fest-data");
const BOOKINGS_FILE = path.join(DATA_FOLDER, "bookings.json");

if (!fs.existsSync(DATA_FOLDER)) {
    fs.mkdirSync(DATA_FOLDER, { recursive: true });
}

if (!fs.existsSync(BOOKINGS_FILE)) {
    fs.writeFileSync(BOOKINGS_FILE, "[]");
}

function readBookings() {
    try {
        return JSON.parse(fs.readFileSync(BOOKINGS_FILE, "utf8"));
    } catch (error) {
        console.error("Could not read bookings:", error.message);
        return [];
    }
}

function saveBookings(bookings) {
    fs.writeFileSync(
        BOOKINGS_FILE,
        JSON.stringify(bookings, null, 2)
    );
}

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Festival payment server is running!",
        environment: process.env.MPESA_ENV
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
            }
        }
    );

    return response.data.access_token;
}

// ==========================================
// FORMAT KENYAN PHONE NUMBER
// ==========================================

function formatPhone(phone) {
    let number = String(phone).replace(/\s+/g, "");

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

    return values.year + values.month + values.day +
        values.hour + values.minute + values.second;
}

// ==========================================
// START SANDBOX PAYMENT
// ==========================================

app.post("/api/mpesa/stkpush", async (req, res) => {
    try {
        // This endpoint must remain sandbox-only.
        if (process.env.MPESA_ENV !== "sandbox") {
            return res.status(403).json({
                success: false,
                message: "This test endpoint is sandbox-only."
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

        const phone = formatPhone(req.body.phone);

        const name = String(req.body.name || "").trim();
        const ticket = String(req.body.ticket || "Test ticket").trim();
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

        const shortcode = process.env.MPESA_SHORTCODE;
        const passkey = process.env.MPESA_PASSKEY;

        if (!shortcode || !passkey) {
            throw new Error("Missing shortcode or passkey in .env");
        }

        const timestamp = getTimestamp();

        const password = Buffer.from(
            shortcode + passkey + timestamp
        ).toString("base64");

        const token = await getAccessToken();

        // Create a booking before requesting payment.
        const bookingId = "FEST-" + crypto.randomUUID();

        const booking = {
            bookingId,
            name,
            phone,
            ticket,
            quantity,

            // Sandbox test amount only.
            amount: 1,
            currency: "KES",

            environment: "sandbox",
            paymentStatus: "pending",
            ticketStatus: "not_issued",

            checkoutRequestId: null,
            merchantRequestId: null,
            mpesaReceiptNumber: null,

            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        const bookings = readBookings();
        bookings.push(booking);
        saveBookings(bookings);

        const response = await axios.post(
            `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
            {
                BusinessShortCode: shortcode,
                Password: password,
                Timestamp: timestamp,
                TransactionType: "CustomerPayBillOnline",
                Amount: 1,
                PartyA: phone,
                PartyB: shortcode,
                PhoneNumber: phone,
                CallBackURL: callbackURL,
                AccountReference: "FESTTEST",
                TransactionDesc: "Festival sandbox test"
            },
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                }
            }
        );

        const data = response.data;

        // Save the Daraja request identifiers.
        const updatedBookings = readBookings();
        const savedBooking = updatedBookings.find(
            item => item.bookingId === bookingId
        );

        if (savedBooking) {
            savedBooking.checkoutRequestId =
                data.CheckoutRequestID || null;

            savedBooking.merchantRequestId =
                data.MerchantRequestID || null;

            savedBooking.updatedAt = new Date().toISOString();

            saveBookings(updatedBookings);
        }

        res.json({
            success: true,
            message: "Sandbox STK request accepted. Payment is not yet confirmed.",
            bookingId,
            checkoutRequestId: data.CheckoutRequestID,
            paymentStatus: "pending"
        });

    } catch (error) {
        console.error(
            "STK Push error:",
            error.response?.data || error.message
        );

        res.status(500).json({
            success: false,
            message: error.response?.data?.errorMessage ||
                error.message ||
                "STK Push request failed."
        });
    }
});

// ==========================================
// M-PESA CALLBACK
// ==========================================

app.post("/api/mpesa/callback", (req, res) => {
    const callback = req.body?.Body?.stkCallback;

    if (!callback) {
        return res.status(400).json({
            success: false,
            message: "Invalid callback data"
        });
    }

    const checkoutId = callback.CheckoutRequestID;
    const resultCode = Number(callback.ResultCode);

    console.log("--------------------------------");
    console.log("M-PESA CALLBACK RECEIVED");
    console.log("Checkout ID:", checkoutId);
    console.log("Result code:", resultCode);
    console.log("Description:", callback.ResultDesc);
    console.log("--------------------------------");

    const bookings = readBookings();

    const booking = bookings.find(
        item => item.checkoutRequestId === checkoutId
    );

    if (booking) {
        if (resultCode === 0) {
            // Callback success is not enough to issue a ticket.
            booking.paymentStatus = "callback_success_unverified";

            const metadata =
                callback.CallbackMetadata?.Item || [];

            const receipt = metadata.find(
                item => item.Name === "MpesaReceiptNumber"
            );

            if (receipt) {
                booking.mpesaReceiptNumber = receipt.Value;
            }

        } else if (resultCode === 1032) {
            booking.paymentStatus = "cancelled";

        } else if (resultCode === 1037) {
            booking.paymentStatus = "timeout";

        } else {
            booking.paymentStatus = "failed";
        }

        booking.callbackResultCode = resultCode;
        booking.callbackDescription = callback.ResultDesc;
        booking.updatedAt = new Date().toISOString();

        saveBookings(bookings);

        console.log("Booking updated:", booking.bookingId);
        console.log("Payment status:", booking.paymentStatus);
    } else {
        console.log(
            "Warning: No matching booking found for this Checkout ID."
        );
    }

    // Acknowledge receipt to Safaricom.
    res.json({
        ResultCode: 0,
        ResultDesc: "Callback received"
    });
});

// ==========================================
// CHECK BOOKING PAYMENT STATUS
// ==========================================

app.get("/api/bookings/:bookingId", (req, res) => {
    const bookings = readBookings();

    const booking = bookings.find(
        item => item.bookingId === req.params.bookingId
    );

    if (!booking) {
        return res.status(404).json({
            success: false,
            message: "Booking not found."
        });
    }

    res.json({
        success: true,
        booking: {
            bookingId: booking.bookingId,
            name: booking.name,
            ticket: booking.ticket,
            quantity: booking.quantity,
            amount: booking.amount,
            currency: booking.currency,
            paymentStatus: booking.paymentStatus,
            ticketStatus: booking.ticketStatus,
            mpesaReceiptNumber: booking.mpesaReceiptNumber
        }
    });
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log(" FESTIVAL PAYMENT SERVER");
    console.log("--------------------------------");
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${process.env.MPESA_ENV}`);
    console.log("Booking tracking: enabled");
    console.log("--------------------------------");
});
