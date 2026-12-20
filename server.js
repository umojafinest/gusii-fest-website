require("dotenv").config();

const express = require("express");
const axios = require("axios");
const { rateLimit } = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const app = express();
app.set("trust proxy", 1);

// ==========================================
// SERVER CONFIGURATION
// ==========================================

const PORT = process.env.PORT || 3000;

const LIVE_ENABLED =
    process.env.MEGAPAY_LIVE_ENABLED === "true";

const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY;
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL;

const MEGAPAY_BASE_URL =
    "https://megapay.co.ke/backend/v1";

app.disable("x-powered-by");

app.use(express.json({ limit: "20kb" }));

app.use(
    express.static(path.join(__dirname, "public"))
);

// ==========================================
// RATE LIMITING
// ==========================================

const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message:
            "Too many payment requests. Please try again later."
    }
});

const verificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message:
            "Too many verification requests. Please try again later."
    }
});

const webhookLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many webhook requests."
    }
});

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
// TICKET PRICES
// ==========================================


const TICKET_PRICES = {
    regular: 1000,
    flashsale: 1,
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
// PHONE NUMBER VALIDATION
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
        throw new Error(
            "Enter a valid Kenyan phone number."
        );
    }

    return number;
}

// ==========================================
// MEGAPAY CONFIGURATION
// ==========================================

function checkMegaPayConfig() {
    if (!MEGAPAY_API_KEY || !MEGAPAY_EMAIL) {
        throw new Error(
            "MegaPay credentials are missing."
        );
    }
}

// ==========================================
// SAFE MEGAPAY ERROR HANDLING
// ==========================================

function getProviderMessage(data) {
    if (!data || typeof data !== "object") {
        return "No valid response from MegaPay.";
    }

    return String(
        data.errorMessage ||
        data.message ||
        data.massage ||
        "MegaPay could not process the request."
    ).slice(0, 250);
}

function safeErrorLog(label, error) {
    // Never log complete Axios errors because they
    // may contain API credentials.

    console.error(
        label,
        error?.message || "Unknown error"
    );
}

// ==========================================
// BOOKING ACCESS TOKEN SECURITY
// ==========================================

function createBookingAccessToken() {
    return crypto.randomBytes(32).toString("hex");
}

function hashBookingAccessToken(token) {
    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");
}

function isValidBookingAccessToken(
    token,
    storedHash
) {
    if (
        typeof token !== "string" ||
        typeof storedHash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(token) ||
        !/^[a-f0-9]{64}$/i.test(storedHash)
    ) {
        return false;
    }

    const suppliedHash = Buffer.from(
        hashBookingAccessToken(token),
        "hex"
    );

    const savedHash = Buffer.from(
        storedHash,
        "hex"
    );

    return (
        suppliedHash.length === savedHash.length &&
        crypto.timingSafeEqual(
            suppliedHash,
            savedHash
        )
    );
}

// ==========================================
// FIND BOOKING
// ==========================================

async function findBooking(bookingId) {
    const { data, error } = await supabase
        .from("bookings")
        .select("*")
        .eq("booking_id", bookingId)
        .maybeSingle();

    if (error) throw error;

    return data;
}

// ==========================================
// AUTOMATIC TICKET GENERATION
// ==========================================

async function issueTickets(booking) {
    if (booking.payment_status !== "paid") {
        throw new Error(
            "Cannot issue tickets before payment."
        );
    }

    const { data: tickets, error } = await supabase
        .rpc("issue_booking_tickets", {
            p_booking_id: booking.booking_id
        });

    if (error) throw error;

    const issuedTickets = tickets || [];

    if (
        issuedTickets.length !==
        Number(booking.quantity)
    ) {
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
// CHECK PAYMENT WITH MEGAPAY
// ==========================================

async function verifyMegaPayTransaction(booking) {
    checkMegaPayConfig();

    if (!booking.checkout_request_id) {
        return {
            status: "uncertain",
            message:
                "Payment reference is not yet available. Contact support before paying again."
        };
    }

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

    if (!result || typeof result !== "object") {
        return {
            status: "unverified",
            message: "Invalid MegaPay status response."
        };
    }

    const completed =
        String(result.ResultCode) === "200" &&
        String(result.TransactionStatus)
            .toLowerCase() === "completed" &&
        String(result.TransactionCode) === "0";

    if (!completed) {
        return {
            status: "pending",
            message:
                "Payment has not been confirmed by MegaPay."
        };
    }

    const correctAmount =
        Number(result.TransactionAmount) ===
        Number(booking.amount);

    const correctReference =
        String(result.TransactionReference) ===
        String(booking.booking_id);

    let correctPhone = false;

    try {
        correctPhone =
            formatPhone(result.Msisdn) ===
            formatPhone(booking.phone);
    } catch {
        correctPhone = false;
    }

    const receipt = String(
        result.TransactionReceipt || ""
    ).trim();

    if (
        !correctAmount ||
        !correctReference ||
        !correctPhone ||
        !receipt
    ) {
        return {
            status: "unverified",
            message:
                "Payment details do not match the booking."
        };
    }

    return {
        status: "paid",
        receipt: receipt,
        message: "Payment independently verified."
    };
}

// ==========================================
// PROCESS VERIFIED PAYMENT
// ==========================================

async function processVerifiedPayment(booking) {
    // Reuse an already verified payment.
    if (booking.payment_status === "paid") {
        const tickets = await issueTickets(booking);

        return {
            paymentStatus: "paid",
            tickets: tickets,
            ticketCount: tickets.length
        };
    }

    const verification =
        await verifyMegaPayTransaction(booking);

    if (verification.status !== "paid") {
        return {
            paymentStatus: verification.status,
            message: verification.message
        };
    }

    // Save the independently verified payment.
    const { error: updateError } = await supabase
        .from("bookings")
        .update({
            payment_status: "paid",
            mpesa_receipt_number:
                verification.receipt,
            callback_result_code: 0,
            callback_description:
                "Verified independently by MegaPay",
            updated_at: new Date().toISOString()
        })
        .eq("booking_id", booking.booking_id)
        .neq("payment_status", "paid");

    if (updateError) throw updateError;

    // Reload the actual database record.
    const paidBooking =
        await findBooking(booking.booking_id);

    if (
        !paidBooking ||
        paidBooking.payment_status !== "paid"
    ) {
        throw new Error(
            "Unable to confirm saved payment."
        );
    }

    const tickets = await issueTickets(paidBooking);

    return {
        paymentStatus: "paid",
        tickets: tickets,
        ticketCount: tickets.length
    };
}

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
        const { error } = await supabase
            .from("bookings")
            .select("booking_id")
            .limit(1);

        if (error) throw error;

        return res.json({
            success: true,
            message: "GUSII FEST server is running!",
            database: "connected",
            paymentProvider: "MegaPay",
            livePaymentsEnabled: LIVE_ENABLED,
            flashSaleActive: isFlashSaleActive()
        });

    } catch (error) {
        safeErrorLog("Health check failed:", error);

        return res.status(500).json({
            success: false,
            message: "Database connection failed."
        });
    }
});

// ==========================================
// PUBLIC TICKET PRICES
// ==========================================

app.get("/api/ticket-prices", (req, res) => {
    res.set("Cache-Control", "no-store");

    return res.json({
        success: true,
        currency: "KES",
        flashSaleActive: isFlashSaleActive(),
        flashSaleExpiry:
            FLASH_SALE_EXPIRY.toISOString(),

        regular: isFlashSaleActive()
            ? TICKET_PRICES.flashsale
            : TICKET_PRICES.regular,

        regularOriginal: TICKET_PRICES.regular,
        vip: TICKET_PRICES.vip,
        vvip: TICKET_PRICES.vvip
    });
});

// ==========================================
// MEGAPAY WEBHOOK
// ==========================================

// This endpoint does not trust the callback as
// proof of payment.
//
// MegaPay sender authentication and webhook
// routing must still be confirmed with the provider.
//
// Never change the client's existing Binary
// website webhook without their authorization.

app.post(
    "/api/megapay/webhook",
    webhookLimiter,
    async (req, res) => {
        try {
            const callback = req.body;

            if (
                !callback ||
                callback.ResponseCode === undefined ||
                !callback.CheckoutRequestID ||
                !callback.TransactionReference
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Invalid MegaPay notification."
                });
            }

            if (Number(callback.ResponseCode) !== 0) {
                return res.status(200).json({
                    success: true,
                    message:
                        "Unsuccessful notification received."
                });
            }

            const bookingId = String(
                callback.TransactionReference
            );

            // Ignore references belonging to other
            // websites using the client's account.
            if (!bookingId.startsWith("FEST-")) {
                return res.status(200).json({
                    success: true,
                    message:
                        "Notification is not for Gusii Fest."
                });
            }

            const booking =
                await findBooking(bookingId);

            if (!booking) {
                return res.status(200).json({
                    success: true,
                    message:
                        "No matching Gusii Fest booking."
                });
            }

            // Do not assume that the webhook ID and
            // MegaPay transaction request ID are the
            // same. This mapping needs confirmation.
            //
            // Until confirmed, only accept callbacks
            // whose IDs actually match.

            if (
                !booking.checkout_request_id ||
                String(callback.CheckoutRequestID) !==
                String(booking.checkout_request_id)
            ) {
                return res.status(409).json({
                    success: false,
                    message:
                        "Checkout reference mismatch."
                });
            }

            // Independently verify payment with
            // MegaPay before issuing any tickets.
            const result =
                await processVerifiedPayment(booking);

            if (result.paymentStatus !== "paid") {
                return res.status(202).json({
                    success: true,
                    paymentStatus:
                        result.paymentStatus,
                    message: result.message
                });
            }

            return res.status(200).json({
                success: true,
                message:
                    "Verified payment processed.",
                bookingId: bookingId,
                ticketCount: result.ticketCount
            });

        } catch (error) {
            safeErrorLog(
                "MegaPay webhook processing failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Webhook processing failed."
            });
        }
    }
);

// ==========================================
// START MEGAPAY PAYMENT
// ==========================================

app.post(
    "/api/mpesa/stkpush",
    paymentLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            if (!LIVE_ENABLED) {
                return res.status(403).json({
                    success: false,
                    message:
                        "Live payments are currently disabled."
                });
            }

            checkMegaPayConfig();

            const name = String(
                req.body?.name || ""
            ).trim();

            const ticket = String(
                req.body?.ticket || ""
            ).trim();

            const quantity = Number(
                req.body?.quantity ?? 1
            );

            if (!name || name.length > 100) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Enter a valid customer name."
                });
            }

            if (
                !Number.isInteger(quantity) ||
                quantity < 1 ||
                quantity > 10
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Quantity must be between 1 and 10."
                });
            }

            let phone;
            let unitPrice;

            try {
                phone = formatPhone(req.body?.phone);
                unitPrice = getTicketPrice(ticket);

            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: error.message
                });
            }

            const totalAmount =
                unitPrice * quantity;

            const bookingId =
                "FEST-" + crypto.randomUUID();

            const bookingAccessToken =
                createBookingAccessToken();

            const bookingAccessTokenHash =
                hashBookingAccessToken(
                    bookingAccessToken
                );

            // Save booking before contacting MegaPay.
            const booking = {
                booking_access_token_hash:
                    bookingAccessTokenHash,

                booking_id: bookingId,
                name: name,
                phone: phone,
                ticket: ticket,
                quantity: quantity,
                unit_price: unitPrice,
                amount: totalAmount,
                currency: "KES",

                environment:
                    process.env.NODE_ENV === "production"
                        ? "production"
                        : "development",

                payment_status: "pending",
                ticket_status: "not_issued",

                checkout_request_id: null,
                merchant_request_id: null,
                mpesa_receipt_number: null,

                created_at:
                    new Date().toISOString(),

                updated_at:
                    new Date().toISOString()
            };

            const { error: insertError } =
                await supabase
                    .from("bookings")
                    .insert(booking);

            if (insertError) throw insertError;

            let response;

            try {
                // Send ONE STK request.
                // Do not automatically retry it.
                response = await axios.post(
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
                            "Content-Type":
                                "application/json"
                        },
                        timeout: 30000
                    }
                );

            } catch (paymentError) {
                safeErrorLog(
                    "MegaPay request failed:",
                    paymentError
                );

                return res.status(502).json({
                    success: false,
                    paymentStatus: "uncertain",

                    message:
                        "Payment request status is uncertain. Do not pay again until support confirms the transaction.",

                    bookingId: bookingId,
                    bookingAccessToken:
                        bookingAccessToken
                });
            }

            const data = response.data;

            if (
                !data ||
                String(data.success) !== "200" ||
                !data.transaction_request_id
            ) {
                return res.status(502).json({
                    success: false,
                    paymentStatus: "unconfirmed",

                    message: getProviderMessage(data),

                    bookingId: bookingId,
                    bookingAccessToken:
                        bookingAccessToken
                });
            }

            // Save the provider transaction ID.
            const { error: updateError } =
                await supabase
                    .from("bookings")
                    .update({
                        checkout_request_id:
                            String(
                                data.transaction_request_id
                            ),

                        updated_at:
                            new Date().toISOString()
                    })
                    .eq("booking_id", bookingId);

            if (updateError) {
                safeErrorLog(
                    "Unable to save payment reference:",
                    updateError
                );

                return res.status(502).json({
                    success: false,
                    paymentStatus: "uncertain",

                    message:
                        "Payment request was sent, but its reference could not be saved. Contact support before paying again.",

                    bookingId: bookingId,
                    bookingAccessToken:
                        bookingAccessToken
                });
            }

            return res.json({
                success: true,

                message:
                    "STK request sent. Enter your M-Pesa PIN.",

                bookingId: bookingId,
                bookingAccessToken:
                    bookingAccessToken,

                ticket: ticket,
                quantity: quantity,
                unitPrice: unitPrice,
                amount: totalAmount,
                currency: "KES",

                checkoutRequestId:
                    data.transaction_request_id,

                paymentStatus: "pending"
            });

        } catch (error) {
            safeErrorLog("Booking error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to process booking."
            });
        }
    }
);

// ==========================================
// VERIFY MEGAPAY PAYMENT
// ==========================================

app.post(
    "/api/mpesa/verify",
    verificationLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const bookingId =
                req.body?.bookingId;

            const bookingAccessToken =
                req.body?.bookingAccessToken;

            if (
                typeof bookingId !== "string" ||
                !bookingId.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Booking ID is required."
                });
            }

            const booking =
                await findBooking(bookingId);

            if (!booking) {
                return res.status(404).json({
                    success: false,
                    message: "Booking not found."
                });
            }

            if (
                !isValidBookingAccessToken(
                    bookingAccessToken,
                    booking.booking_access_token_hash
                )
            ) {
                return res.status(403).json({
                    success: false,
                    message:
                        "Invalid booking access credentials."
                });
            }

            const result =
                await processVerifiedPayment(booking);

            if (result.paymentStatus === "paid") {
                return res.json({
                    success: true,
                    paymentStatus: "paid",
                    ticketCount: result.ticketCount,
                    tickets: result.tickets,

                    message:
                        "Payment verified. Tickets issued successfully."
                });
            }

            if (
                result.paymentStatus === "unverified" ||
                result.paymentStatus === "uncertain"
            ) {
                return res.status(409).json({
                    success: false,
                    paymentStatus:
                        result.paymentStatus,
                    message: result.message
                });
            }

            return res.json({
                success: true,
                paymentStatus: "pending",
                message: result.message
            });

        } catch (error) {
            safeErrorLog(
                "Payment verification failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message: "Unable to verify payment."
            });
        }
    }
);

// ==========================================
// CHECK BOOKING STATUS
// ==========================================

app.post(
    "/api/bookings/:bookingId",
    verificationLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const bookingId =
                req.params.bookingId;

            const bookingAccessToken =
                req.body?.bookingAccessToken;

            const booking =
                await findBooking(bookingId);

            if (!booking) {
                return res.status(404).json({
                    success: false,
                    message: "Booking not found."
                });
            }

            if (
                !isValidBookingAccessToken(
                    bookingAccessToken,
                    booking.booking_access_token_hash
                )
            ) {
                return res.status(403).json({
                    success: false,
                    message:
                        "Invalid booking access credentials."
                });
            }

            return res.json({
                success: true,

                booking: {
                    bookingId: booking.booking_id,
                    ticket: booking.ticket,
                    quantity: booking.quantity,
                    unitPrice: booking.unit_price,
                    amount: booking.amount,
                    currency: booking.currency,

                    paymentStatus:
                        booking.payment_status,

                    ticketStatus:
                        booking.ticket_status
                }
            });

        } catch (error) {
            safeErrorLog(
                "Booking lookup failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to retrieve booking."
            });
        }
    }
);

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log(" GUSII FEST PAYMENT SERVER");
    console.log("--------------------------------");

    console.log(`Server running on port ${PORT}`);

    console.log("Payment provider: MegaPay");

    console.log(
        "Live payments enabled:",
        LIVE_ENABLED
    );

    console.log("Database: Supabase");
});