# Bechedaw – Community Marketplace Backend

Bechedaw Server is the RESTful backend API for the Bechedaw community marketplace platform. It manages authentication, authorization, product listings, seller applications, orders, payments, reviews, notifications, and AI-powered product recommendations.

The backend is developed using Node.js, Express.js, TypeScript, and MongoDB. It provides role-based access control for buyers, sellers, and administrators while supporting marketplace operations and third-party integrations.

## Live Website

Visit Bechedaw - https://bechedaw-woad.vercel.app

Backend API - https://bechedaw-server1.onrender.com

API Health Check - https://bechedaw-server1.onrender.com/api/health

## Features

### User Management

- User registration and authentication.
- Buyer and seller registration.
- User profile management.
- Role-based user management.
- User account status management.
- Ban and unban user accounts.
- Authenticated user information retrieval.
- Protected user operations.

### Buyer Features

- Retrieve available product listings.
- Search and filter products.
- Retrieve detailed product information.
- Add products to a wishlist.
- Remove products from a wishlist.
- Retrieve wishlist information.
- Create product orders.
- Manage shipping information.
- Retrieve purchase history.
- Track order and delivery status.
- Confirm product delivery.
- Submit product reviews and ratings.
- Retrieve payment history.
- Submit seller applications.
- Retrieve buyer dashboard statistics.

### Seller Features

- Seller application management.
- Seller approval status verification.
- Create new product listings.
- Update existing product listings.
- Delete product listings.
- Manage product availability.
- Retrieve seller-specific listings.
- Retrieve sales and order information.
- Update shipping status.
- Retrieve seller dashboard statistics.
- Monitor sales performance.
- Manage seller profile information.

### Admin Features

- Retrieve marketplace dashboard statistics.
- Manage registered users.
- Ban and unban users.
- Review seller applications.
- Approve or reject seller applications.
- Suspend seller accounts.
- Manage product categories.
- Approve or reject product listings.
- Manage featured product listings.
- Remove inappropriate listings.
- Manage marketplace orders.
- Monitor payment transactions.
- Process and manage refunds.
- Moderate customer reviews.
- Manage administrator profile information.

### Product Management

- Product creation and management.
- Dynamic product listing retrieval.
- Product search functionality.
- Category-based product filtering.
- Price-based product filtering.
- Location-based product filtering.
- Product availability management.
- Featured product management.
- Product approval management.
- Seller ownership verification.

### AI Shopping Assistant

- Google Gemini API integration.
- Natural language query processing.
- AI-powered product discovery.
- Bengali, English, and Banglish query support.
- Budget extraction and filtering.
- Location-based product recommendations.
- Category-based product matching.
- Context-aware follow-up queries.
- Database-driven product recommendations.
- Structured AI response handling.

### Authentication & Security

- Better Auth integration.
- Email and password authentication.
- JWT-based API authentication.
- Session management.
- JWT verification.
- Role-based authorization.
- Protected API endpoints.
- Server-side permission validation.
- Password validation.
- Banned-user access restrictions.
- Seller approval verification.
- CORS configuration.
- API rate limiting.
- Environment variable management.

### Payment Integration

- Stripe Checkout integration.
- Payment session creation.
- Server-side payment verification.
- Stripe webhook verification support.
- Payment status management.
- Transaction history management.
- Refund management.
- Refund synchronization.
- Order and payment synchronization.

### Notification Management

- User-specific notifications.
- Order-related notifications.
- Seller application notifications.
- Unread notification count.
- Mark notifications as read.
- Notification history management.

### Additional Features

- RESTful API architecture.
- TypeScript support.
- MongoDB database integration.
- Database indexing.
- Request validation.
- Error handling.
- HTTP status code management.
- Modular API structure.
- Reusable middleware.
- API health check endpoint.

## Technology Stack

### Backend

- Node.js
- Express.js
- TypeScript

### Database

- MongoDB
- MongoDB Atlas
- MongoDB Node.js Driver

### Authentication & Security

- Better Auth
- Better Auth MongoDB Adapter
- JSON Web Token (JWT)
- JOSE
- CORS
- Express Rate Limit

### Integrations

- Stripe
- Google Gemini API

### Development Tools

- Git
- GitHub
- Postman
- TSX
- Dotenv
- npm

### Deployment

- Render (Backend)
- Vercel (Frontend)
- MongoDB Atlas (Database)

## Installation & Setup

### Prerequisites

- Node.js
- npm
- Git
- MongoDB Atlas Account
- Stripe Account
- Google Gemini API Key

### 1. Clone the Server Repository

git clone https://github.com/harun-codes/BecheDaw-Server1.git

### 2. Navigate to the Project Directory

cd BecheDaw-Server1

### 3. Install Dependencies

npm install

### 4. Configure Environment Variables

Create a `.env` file in the root directory and configure the required environment variables.

#### Required Environment Variables

NODE_ENV=development

PORT=5000

CLIENT_URL=http://localhost:3000

MONGODB_URI=your_mongodb_connection_string
MONGODB_DB_NAME=your_database_name

BETTER_AUTH_SECRET=your_better_auth_secret
BETTER_AUTH_URL=http://localhost:5000

STRIPE_SECRET_KEY=your_stripe_secret_key
STRIPE_PUBLISHABLE_KEY=your_stripe_publishable_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret

GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_gemini_model

Replace the placeholder values with your own configuration.

Keep all secret keys and database credentials private. Never commit the `.env` file to GitHub.

### 5. Run the Development Server

npm run dev

The server will run at (http://localhost:5000).

### 6. Check API Health

Open the following URL in your browser.

http://localhost:5000/api/health

Expected response:

json
{
  "success": true,
  "message": "Bechedaw API is running"
}

### 7. Run TypeScript Type Checking

npm run typecheck

### 8. Build for Production

npm run build

### 9. Start the Production Server

npm start

## API Base URL

### Development

http://localhost:5000/api

### Production

https://bechedaw-server1.onrender.com/api

## API Authentication

Protected API endpoints require a valid JWT access token.

Include the access token in the Authorization header.

Authorization: Bearer <your_access_token>

Access to protected resources depends on the authenticated user's role and account status.

## Related Repositories

- Client Repository - https://github.com/harun-codes/BecheDaw-Client
- Server Repository - https://github.com/harun-codes/BecheDaw-Server1

## License

This project was developed by Harun Or Roshid.
