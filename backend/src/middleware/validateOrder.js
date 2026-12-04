
const ORDER_STATUSES = [
    'placed',
    'accepted',
    'rider_assigned',
    'picked_up',
    'delivered',
    'cancelled'
];

function badRequest(res, message) {
    return res.status(400).json({
        success: false,
        message
    });
}

function validId(value) {
    return (
        ['number', 'string'].includes(typeof value) &&
        /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value))
    );
}

function validText(value, maxLength) {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        value.trim().length <= maxLength
    );
}

function validNumber(value, min, max) {
    if (
        !['number', 'string'].includes(typeof value) ||
        String(value).trim() === ''
    ) {
        return false;
    }

    const number = Number(value);

    return (
        Number.isFinite(number) &&
        number >= min &&
        number <= max
    );
}

// Validate new order data
function validateCreateOrder(req, res, next) {

    const body = req.body;

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return badRequest(res, 'Invalid order data.');
    }

    const allowedFields = [
        'store_id',
        'customer_name',
        'customer_phone',
        'customer_address',
        'customer_latitude',
        'customer_longitude',
        'amount',
        'category'
    ];

    if (Object.keys(body).some(key => !allowedFields.includes(key))) {
        return badRequest(res, 'Unsupported order fields.');
    }

    const {
        store_id,
        customer_name,
        customer_phone,
        customer_address,
        customer_latitude,
        customer_longitude,
        amount,
        category
    } = body;

    if (!validId(store_id)) {
        return badRequest(res, 'Valid store ID is required.');
    }

    if (!validText(customer_name, 120)) {
        return badRequest(res, 'Valid customer name is required.');
    }

    if (!validText(customer_address, 255)) {
        return badRequest(res, 'Valid customer address is required.');
    }

    if (!validNumber(customer_latitude, -90, 90)) {
        return badRequest(res, 'Invalid customer latitude.');
    }

    if (!validNumber(customer_longitude, -180, 180)) {
        return badRequest(res, 'Invalid customer longitude.');
    }

    if (
        !validNumber(amount, 0.01, 99999999.99) ||
        !/^\d+(\.\d{1,2})?$/.test(String(amount))
    ) {
        return badRequest(res, 'Invalid order amount.');
    }

    if (
        customer_phone != null &&
        customer_phone !== '' &&
        !validText(customer_phone, 30)
    ) {
        return badRequest(res, 'Invalid customer phone.');
    }

    if (
        category != null &&
        category !== '' &&
        !validText(category, 100)
    ) {
        return badRequest(res, 'Invalid order category.');
    }

    req.validatedOrder = {
        store_id: Number(store_id),
        customer_name: customer_name.trim(),
        customer_phone: customer_phone?.trim() || null,
        customer_address: customer_address.trim(),
        customer_latitude: Number(customer_latitude),
        customer_longitude: Number(customer_longitude),
        amount: Number(amount),
        category: category?.trim() || null
    };

    next();
}

// Validate order ID from URL
function validateOrderId(req, res, next) {

    if (!validId(req.params.id)) {
        return badRequest(res, 'Invalid order ID.');
    }

    req.validatedOrderId = Number(req.params.id);

    next();
}

// Validate filtering and pagination
function validateOrderQuery(req, res, next) {

    const {
        status,
        page = '1',
        limit = '20'
    } = req.query;

    if (
        status !== undefined &&
        !ORDER_STATUSES.includes(status)
    ) {
        return badRequest(res, 'Invalid order status.');
    }

    if (!validId(page) || Number(page) > 1000000) {
        return badRequest(res, 'Invalid page number.');
    }

    if (!validId(limit) || Number(limit) > 100) {
        return badRequest(res, 'Limit must be between 1 and 100.');
    }

    req.validatedQuery = {
        status,
        page: Number(page),
        limit: Number(limit)
    };

    next();
}

module.exports = {
    validateCreateOrder,
    validateOrderId,
    validateOrderQuery
};
