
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
// 1. SERVER CONFIGURATION
// ==========================================

const PORT = process.env.PORT || 3000;

const LIVE_ENABLED =
    process.env.MEGAPAY_LIVE_ENABLED === "true";

const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY;
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL;

const MEGAPAY_BASE_URL =
    "https://megapay.co.ke/backend/v1";

app.disable("x-powered-by");

// ==========================================
// CORS CONFIGURATION
// ==========================================

const allowedOrigins = [
    "https://gusiifest.netlify.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000"
];

app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (origin && allowedOrigins.includes(origin)) {
        res.setHeader(
            "Access-Control-Allow-Origin",
            origin
        );

        res.setHeader(
            "Access-Control-Allow-Methods",
            "GET, POST, OPTIONS"
        );

        res.setHeader(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization"
        );

        res.setHeader("Vary", "Origin");
    }

    if (req.method === "OPTIONS") {
        if (origin && !allowedOrigins.includes(origin)) {
            return res.sendStatus(403);
        }

        return res.sendStatus(204);
    }

    next();
});

app.use(express.json({ limit: "20kb" }));

app.use(
    express.static(path.join(__dirname, "public"))
);
// ==========================================
// 2. RATE LIMITING
// ==========================================

function createLimiter(limit, message) {
    return rateLimit({
        windowMs: 15 * 60 * 1000,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
            success: false,
            message
        }
    });
}

const paymentLimiter = createLimiter(
    10,
    "Too many payment requests. Please try again later."
);

const verificationLimiter = createLimiter(
    120,
    "Too many verification requests. Please try again later."
);


const recoveryLimiter = createLimiter(
    30,
    "Too many recovery requests. Please try again later."
);

const findTicketLimiter = createLimiter(
    5,
    "Too many ticket lookup attempts. Please try again later."
);
const webhookLimiter = createLimiter(
    60,
    "Too many webhook requests."
);

// ==========================================
// 3. SUPABASE CONNECTION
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
// 4. TICKET PRICES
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
// 5. PHONE NUMBER VALIDATION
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
// 6. MEGAPAY CONFIGURATION
// ==========================================

function checkMegaPayConfig() {
    if (!MEGAPAY_API_KEY || !MEGAPAY_EMAIL) {
        throw new Error(
            "MegaPay credentials are missing."
        );
    }
}

// ==========================================
// 7. SAFE ERROR HANDLING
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
    console.error(
        label,
        error?.message || "Unknown error"
    );
}

// ==========================================
// 8. SECURE BOOKING CREDENTIALS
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

function hashRecoverySecret(secret) {
    return crypto
        .createHash("sha256")
        .update(secret)
        .digest("hex");
}

// The access token is derived from the browser's
// recovery secret and booking ID.
//
// This allows the browser to recover the same
// access token after a lost server response.

function deriveBookingAccessToken(
    bookingId,
    recoverySecret
) {
    return crypto
        .createHmac("sha256", recoverySecret)
        .update("GUSII-FEST-BOOKING:" + bookingId)
        .digest("hex");
}

function isValidHexSecret(value) {
    return (
        typeof value === "string" &&
        /^[a-f0-9]{64}$/i.test(value)
    );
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

function isValidRecoverySecret(
    suppliedSecret,
    storedHash
) {
    if (
        !isValidHexSecret(suppliedSecret) ||
        typeof storedHash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(storedHash)
    ) {
        return false;
    }

    const suppliedHash = Buffer.from(
        hashRecoverySecret(suppliedSecret),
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
// 9. FIND BOOKING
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

async function findBookingByRequestId(requestId) {
    const { data, error } = await supabase
        .from("bookings")
        .select("*")
        .eq("client_request_id", requestId)
        .maybeSingle();

    if (error) throw error;

    return data;
}

// ==========================================
// 10. RECOVERY RESPONSE
// ==========================================

function createBookingRecoveryResponse(
    booking,
    accessToken,
    reused = false
) {
    const paymentStatus =
        booking.payment_status || "pending";

    const hasProviderReference =
        Boolean(booking.checkout_request_id);

    let message =
        "Your existing booking was recovered. No new payment prompt was sent.";

    if (!hasProviderReference && paymentStatus !== "paid") {
        message =
            "Your booking was found, but its MegaPay reference is unavailable. Contact festival support before paying again.";
    }

    return {
        success: true,
        reused,
        bookingId: booking.booking_id,
        bookingAccessToken: accessToken,
        paymentStatus,
        ticketStatus: booking.ticket_status,
        hasProviderReference,
        ticket: booking.ticket,
        quantity: booking.quantity,
        amount: booking.amount,
        currency: booking.currency,
        message
    };
}

// ==========================================
// 11. AUTOMATIC TICKET GENERATION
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
// 12. CHECK PAYMENT WITH MEGAPAY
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
        receipt,
        message: "Payment independently verified."
    };
}

// ==========================================
// 13. PROCESS VERIFIED PAYMENT
// ==========================================

async function processVerifiedPayment(booking) {
    if (booking.payment_status === "paid") {
        const tickets = await issueTickets(booking);

        return {
            paymentStatus: "paid",
            tickets,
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
        tickets,
        ticketCount: tickets.length
    };
}

// ==========================================
// 14. HEALTH CHECK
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
            flashSaleActive: isFlashSaleActive(),
            bookingRecovery: true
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
// 15. PUBLIC TICKET PRICES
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
// 16. RECOVER A BOOKING
// ==========================================

app.post(
    "/api/bookings/recover",
    recoveryLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const requestId =
                req.body?.clientRequestId;

            const recoverySecret =
                req.body?.clientRecoverySecret;

            if (
                !isValidHexSecret(requestId) ||
                !isValidHexSecret(recoverySecret)
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Invalid booking recovery credentials."
                });
            }

            const booking =
                await findBookingByRequestId(requestId);

            if (!booking) {
                return res.status(404).json({
                    success: false,
                    message:
                        "No booking was found for these recovery details."
                });
            }

            if (
                !isValidRecoverySecret(
                    recoverySecret,
                    booking.client_recovery_secret_hash
                )
            ) {
                return res.status(403).json({
                    success: false,
                    message:
                        "Booking recovery verification failed."
                });
            }

            const accessToken =
                deriveBookingAccessToken(
                    booking.booking_id,
                    recoverySecret
                );

            const expectedHash =
                hashBookingAccessToken(accessToken);

            // Restore the same deterministic access token.
            const { error: updateError } = await supabase
                .from("bookings")
                .update({
                    booking_access_token_hash:
                        expectedHash,
                    updated_at: new Date().toISOString()
                })
                .eq("booking_id", booking.booking_id)
                .eq(
                    "client_recovery_secret_hash",
                    hashRecoverySecret(recoverySecret)
                );

            if (updateError) throw updateError;

            const refreshedBooking =
                await findBooking(booking.booking_id);

            if (
                !refreshedBooking ||
                !isValidBookingAccessToken(
                    accessToken,
                    refreshedBooking.booking_access_token_hash
                )
            ) {
                throw new Error(
                    "Unable to restore booking access."
                );
            }

            return res.json(
                createBookingRecoveryResponse(
                    refreshedBooking,
                    accessToken,
                    true
                )
            );

        } catch (error) {
            safeErrorLog(
                "Booking recovery failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to recover this booking. Please contact festival support."
            });
        }
    }
);


// ==========================================
// 17. MEGAPAY WEBHOOK
// ==========================================

app.post(
    "/api/megapay/webhook",
    webhookLimiter,
    async (req, res) => {
        try {
            const callback = req.body;

            if (
                !callback ||
                callback.ResponseCode === undefined ||
                !callback.TransactionReference
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid MegaPay notification."
                });
            }

            if (Number(callback.ResponseCode) !== 0) {
                return res.status(200).json({
                    success: true,
                    message: "Unsuccessful notification received."
                });
            }

            const bookingId = String(
                callback.TransactionReference
            ).trim();

            if (!bookingId.startsWith("FEST-")) {
                return res.status(200).json({
                    success: true,
                    message: "Not a Gusii Fest transaction."
                });
            }

            const booking = await findBooking(bookingId);

            if (!booking) {
                return res.status(200).json({
                    success: true,
                    message: "No matching booking."
                });
            }

            // Do not compare CheckoutRequestID with
            // transaction_request_id. MegaPay uses
            // different identifiers for these fields.
            //
            // Independently verify the transaction using
            // the saved booking reference and MegaPay API.

            const result =
                await processVerifiedPayment(booking);

            if (result.paymentStatus !== "paid") {
                return res.status(202).json({
                    success: true,
                    paymentStatus: result.paymentStatus,
                    message: result.message
                });
            }

            return res.status(200).json({
                success: true,
                message: "Verified payment processed.",
                bookingId,
                ticketCount: result.ticketCount
            });

        } catch (error) {
            safeErrorLog(
                "MegaPay webhook processing failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message: "Webhook processing failed."
            });
        }
    }
);


// ==========================================
// 18. START MEGAPAY PAYMENT
// ==========================================

app.post(
    "/api/mpesa/stkpush",
    paymentLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        let createdBooking = null;
        let accessToken = null;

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

            const requestId =
                req.body?.clientRequestId;

            const recoverySecret =
                req.body?.clientRecoverySecret;

            // Require browser-generated recovery credentials.
            if (
                !isValidHexSecret(requestId) ||
                !isValidHexSecret(recoverySecret)
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Booking security information is missing. Refresh the page and try again."
                });
            }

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

            // If this request ID already exists,
            // NEVER send another STK request.
            const existingBooking =
                await findBookingByRequestId(requestId);

            if (existingBooking) {
                if (
                    !isValidRecoverySecret(
                        recoverySecret,
                        existingBooking.client_recovery_secret_hash
                    )
                ) {
                    return res.status(409).json({
                        success: false,
                        message:
                            "This booking request ID is already in use. Recovery verification failed."
                    });
                }

                const existingAccessToken =
                    deriveBookingAccessToken(
                        existingBooking.booking_id,
                        recoverySecret
                    );

                const existingHash =
                    hashBookingAccessToken(
                        existingAccessToken
                    );

                const { error: restoreError } =
                    await supabase
                        .from("bookings")
                        .update({
                            booking_access_token_hash:
                                existingHash,
                            updated_at:
                                new Date().toISOString()
                        })
                        .eq(
                            "booking_id",
                            existingBooking.booking_id
                        )
                        .eq(
                            "client_recovery_secret_hash",
                            hashRecoverySecret(recoverySecret)
                        );

                if (restoreError) throw restoreError;

                const refreshed =
                    await findBooking(
                        existingBooking.booking_id
                    );

                if (
                    !refreshed ||
                    !isValidBookingAccessToken(
                        existingAccessToken,
                        refreshed.booking_access_token_hash
                    )
                ) {
                    throw new Error(
                        "Unable to restore existing booking."
                    );
                }

                return res.status(200).json(
                    createBookingRecoveryResponse(
                        refreshed,
                        existingAccessToken,
                        true
                    )
                );
            }

            const bookingId =
                "FEST-" + crypto.randomUUID();

            accessToken =
                deriveBookingAccessToken(
                    bookingId,
                    recoverySecret
                );

            const bookingAccessTokenHash =
                hashBookingAccessToken(accessToken);

            const booking = {
                booking_access_token_hash:
                    bookingAccessTokenHash,

                client_request_id: requestId,

                client_recovery_secret_hash:
                    hashRecoverySecret(recoverySecret),

                booking_id: bookingId,
                name,
                phone,
                ticket,
                quantity,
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

                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            };

            // Unique request ID prevents concurrent
            // duplicate submissions from creating
            // multiple bookings.
            const { error: insertError } =
                await supabase
                    .from("bookings")
                    .insert(booking);

            if (insertError) {
                // Another identical request may have
                // inserted the booking concurrently.
                if (insertError.code === "23505") {
                    const duplicate =
                        await findBookingByRequestId(
                            requestId
                        );

                    if (
                        duplicate &&
                        isValidRecoverySecret(
                            recoverySecret,
                            duplicate.client_recovery_secret_hash
                        )
                    ) {
                        const duplicateToken =
                            deriveBookingAccessToken(
                                duplicate.booking_id,
                                recoverySecret
                            );

                        const duplicateHash =
                            hashBookingAccessToken(
                                duplicateToken
                            );

                        const { error: duplicateUpdateError } =
                            await supabase
                                .from("bookings")
                                .update({
                                    booking_access_token_hash:
                                        duplicateHash,
                                    updated_at:
                                        new Date().toISOString()
                                })
                                .eq(
                                    "booking_id",
                                    duplicate.booking_id
                                );

                        if (duplicateUpdateError) {
                            throw duplicateUpdateError;
                        }

                        const refreshed =
                            await findBooking(
                                duplicate.booking_id
                            );

                        return res.status(200).json(
                            createBookingRecoveryResponse(
                                refreshed,
                                duplicateToken,
                                true
                            )
                        );
                    }
                }

                throw insertError;
            }

            createdBooking = booking;

            // Only the original successful insert
            // reaches this single MegaPay request.
            let response;

            try {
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
                    bookingId,
                    bookingAccessToken: accessToken
                });
            }

            const data = response.data;

           if (
    !data ||
    !(
        data.success === true ||
        String(data.success) === "200"
    ) ||
    !data.transaction_request_id
) {
                console.error(
                    "MegaPay initiation response was not successful:",
                    {
                        httpStatus: response.status,
                        responseKeys:
                            data && typeof data === "object"
                                ? Object.keys(data)
                                : [],
                        providerSuccess:
                            data?.success ?? null,
                        hasTransactionRequestId:
                            Boolean(data?.transaction_request_id)
                    }
                );

                return res.status(502).json({
                    success: false,
                    paymentStatus: "unconfirmed",
                    message: getProviderMessage(data),
                    bookingId,
                    bookingAccessToken: accessToken
                });
            }

            const { error: updateError } =
                await supabase
                    .from("bookings")
                    .update({
                        checkout_request_id:
                            String(data.transaction_request_id),
                        updated_at: new Date().toISOString()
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
                    bookingId,
                    bookingAccessToken: accessToken
                });
            }

            return res.json({
                success: true,
                message:
                    "STK request sent. Enter your M-Pesa PIN.",

                bookingId,
                bookingAccessToken: accessToken,

                ticket,
                quantity,
                unitPrice,
                amount: totalAmount,
                currency: "KES",

                checkoutRequestId:
                    data.transaction_request_id,

                paymentStatus: "pending"
            });

        } catch (error) {
            safeErrorLog("Booking error:", error);

            // If the booking was already inserted,
            // the browser can recover it using its
            // previously saved recovery credentials.
            return res.status(500).json({
                success: false,
                paymentStatus:
                    createdBooking ? "uncertain" : undefined,
                message: createdBooking
                    ? "Your booking was saved, but its payment status needs checking. Recover your booking before trying again."
                    : "Unable to process booking."
            });
        }
    }
);

// ==========================================
// 19. VERIFY MEGAPAY PAYMENT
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
                    paymentStatus: result.paymentStatus,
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
                message:
                    "Unable to verify payment."
            });
        }
    }
);

// ==========================================
// 20. CHECK BOOKING STATUS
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
                    paymentStatus: booking.payment_status,
                    ticketStatus: booking.ticket_status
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
// 21. FIND MY TICKET - SECURE RECOVERY
// ==========================================

app.post(
    "/api/tickets/find",
    findTicketLimiter,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const bookingId = String(
                req.body?.bookingId || ""
            ).trim();

            const phoneInput = String(
                req.body?.phone || ""
            ).trim();

            const receiptInput = String(
                req.body?.receipt || ""
            ).trim().toUpperCase();

            if (
                !/^FEST-[a-f0-9-]{36}$/i.test(bookingId) ||
                !phoneInput ||
                !receiptInput ||
                receiptInput.length > 30
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Enter valid booking details."
                });
            }

            let phone;

            try {
                phone = formatPhone(phoneInput);
            } catch {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid Kenyan phone number."
                });
            }

            const booking = await findBooking(bookingId);

            // Use the same response for failed matches
            // so the endpoint does not reveal booking records.
            if (
                !booking ||
                booking.payment_status !== "paid" ||
                booking.ticket_status !== "issued" ||
                formatPhone(booking.phone) !== phone ||
                String(booking.mpesa_receipt_number || "")
                    .trim()
                    .toUpperCase() !== receiptInput
            ) {
                return res.status(404).json({
                    success: false,
                    message:
                        "We could not verify these details. Check them and try again."
                });
            }

            const { data: tickets, error } = await supabase
                .from("tickets")
                .select(
                    "ticket_number, qr_token, ticket_status, ticket_index"
                )
                .eq("booking_id", booking.booking_id)
                .eq("ticket_status", "valid")
                .order("ticket_index", { ascending: true });

            if (error) throw error;

            if (
                !tickets ||
                tickets.length !== Number(booking.quantity) ||
                tickets.some(ticket =>
                    !ticket.ticket_number || !ticket.qr_token
                )
            ) {
                return res.status(409).json({
                    success: false,
                    message:
                        "Your payment is confirmed, but your ticket details are not ready. Please contact festival support."
                });
            }

            return res.json({
                success: true,
                message: "Your ticket has been recovered.",
                booking: {
                    bookingId: booking.booking_id,
                    ticket: booking.ticket,
                    quantity: booking.quantity,
                    amount: booking.amount,
                    currency: booking.currency,
                    receipt: booking.mpesa_receipt_number
                },
                tickets: tickets.map(ticket => ({
                    ticketNumber: ticket.ticket_number,
                    qrToken: ticket.qr_token,
                    status: ticket.ticket_status
                }))
            });

        } catch (error) {
            safeErrorLog(
                "Find ticket failed:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to retrieve your ticket right now."
            });
        }
    }
);

// ==========================================
// 22. START SERVER
// ==========================================

// ==========================================
// 21. START SERVER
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
    console.log("Booking recovery: enabled");
});
