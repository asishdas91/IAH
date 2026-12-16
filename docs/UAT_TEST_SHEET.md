# UAT Test Sheet - onboarding and orders (NSE UAT only, no real money)

Site: https://uat.investawarehub.com (orange banner must be visible on every screen).
Mark each line PASS / FAIL and note what you saw. For every FAIL take a screenshot including the red message.

## A. Create the firm-owner login (server, once)
    cd /var/www/mf_app_uat/backend && node scripts/create_user.js "Your Name" owner@example.com PARTNER_ADMIN
(Type a password of 10+ characters at the hidden prompt. Use a different email from the Super Admin.)

## B. Firm owner login
1. Log in as the firm owner. [ ] PASS  [ ] FAIL
2. Menu shows: 5-Step KYC & Mandate, NSE Order Desk & Book, Sub-agents, Pay Scripts, Payouts & Ledger, White-Label & Plans. [ ]
3. Menu does NOT show Platform Command Center. [ ]

## C. Client onboarding (KYC wizard)
4. Enter a test PAN and run KYC check. Result is one of Verified / Not verified / Unknown (NSE gave no clear answer). Note which: ______
5. Bank check with a valid IFSC + account: format check passes; wrong IFSC is rejected. [ ]
6. Complete the wizard to create the client. A client code like IA12345678 is shown. Note code: ______
7. The same client appears in the client list for this firm owner. [ ]

## D. Order desk
8. Search a scheme by name (e.g. a large AMC). Results appear; only REGULAR plans for an MFD firm. [ ]
9. Place a small purchase (e.g. Rs 1,000) for the test client. NSE UAT returns an order id / status. Note: ______
10. Open the order book: the order is listed with its NSE status. [ ]
11. Try a purchase below the scheme minimum: a clear error is shown. [ ]

## E. Sub-agents and payouts
12. Sub-agents: add an agent by PAN. Agent appears in the list. [ ]
13. Pay Scripts: create a script (e.g. 50% of commission to agent). Saved without error. [ ]
14. Payouts & Ledger opens and loads (empty is fine at this stage). [ ]

## F. Safety checks
15. Log out and log in as the Super Admin: client data of the firm is NOT visible there. [ ]
16. Open https://uat.investawarehub.com/api/health : environment is "UAT". [ ]

Send the filled-in sheet (or screenshots of FAIL lines). Fixes go through the normal PR -> UAT -> PROD path.
