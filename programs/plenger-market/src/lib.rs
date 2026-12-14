use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};

declare_id!("FZnxhGecp68K2iaRCBRXNtzpTYNtuX8bQS8AnM9w4ysj");

// Plenger Prediction Market — parimutuel, Solana devnet only (contract C6).
// One market per token per day: ALIVE (1) or DEAD (2), outcome per contract C4.
// Payout = stake * total_pool / winning_pool, no fee. Checked u128 arithmetic.

pub const SIDE_ALIVE: u8 = 1;
pub const SIDE_DEAD: u8 = 2;
pub const OUTCOME_UNKNOWN: u8 = 3;
pub const MAX_STAKE_LAMPORTS: u64 = 100_000_000; // 0.1 SOL
pub const REFUND_AFTER_SECS: i64 = 72 * 3600;

#[program]
pub mod plenger_market {
    use super::*;

    pub fn create_market(
        ctx: Context<CreateMarket>,
        day: u32,
        is_demo: bool,
        open_ts: i64,
        close_ts: i64,
    ) -> Result<()> {
        require!(close_ts > open_ts, MarketError::InvalidWindow);
        require!((20200101..=20991231).contains(&day), MarketError::InvalidDay);
        let market = &mut ctx.accounts.market;
        market.authority = ctx.accounts.authority.key();
        market.gatekeeper = ctx.accounts.gatekeeper.key();
        market.token_mint = ctx.accounts.token_mint.key();
        market.day = day;
        market.is_demo = is_demo;
        market.open_ts = open_ts;
        market.close_ts = close_ts;
        market.pool_alive = 0;
        market.pool_dead = 0;
        market.outcome = 0;
        market.resolved = false;
        market.bump = ctx.bumps.market;
        Ok(())
    }

    pub fn place_bet(ctx: Context<PlaceBet>, side: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market = &ctx.accounts.market;
        require!(!market.resolved, MarketError::AlreadyResolved);
        require!(now >= market.open_ts && now < market.close_ts, MarketError::MarketClosed);
        require!(side == SIDE_ALIVE || side == SIDE_DEAD, MarketError::InvalidSide);
        require!(amount > 0 && amount <= MAX_STAKE_LAMPORTS, MarketError::InvalidStake);

        transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.market.to_account_info(),
                },
            ),
            amount,
        )?;

        let market = &mut ctx.accounts.market;
        if side == SIDE_ALIVE {
            market.pool_alive = market.pool_alive.checked_add(amount).ok_or(MarketError::Overflow)?;
        } else {
            market.pool_dead = market.pool_dead.checked_add(amount).ok_or(MarketError::Overflow)?;
        }
        let position = &mut ctx.accounts.position;
        position.market = market.key();
        position.user = ctx.accounts.user.key();
        position.side = side;
        position.amount = amount;
        position.claimed = false;
        position.bump = ctx.bumps.position;
        Ok(())
    }

    pub fn resolve(ctx: Context<Resolve>, outcome: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market = &mut ctx.accounts.market;
        require!(!market.resolved, MarketError::AlreadyResolved);
        require!(
            outcome == SIDE_ALIVE || outcome == SIDE_DEAD || outcome == OUTCOME_UNKNOWN,
            MarketError::InvalidOutcome
        );
        // Demo markets (already-evaluated day, outcome public) may resolve any time.
        require!(market.is_demo || now >= market.close_ts, MarketError::TooEarlyToResolve);
        market.outcome = outcome;
        market.resolved = true;
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let market = &ctx.accounts.market;
        require!(market.resolved, MarketError::NotResolved);
        let amount = claimable(market, &ctx.accounts.position)?;
        settle(&mut ctx.accounts.market, &mut ctx.accounts.position, &ctx.accounts.user.to_account_info(), amount)
    }

    pub fn refund_expired(ctx: Context<Claim>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market = &ctx.accounts.market;
        let refundable = refund_condition(market)
            || (!market.resolved && now >= market.close_ts.checked_add(REFUND_AFTER_SECS).ok_or(MarketError::Overflow)?);
        require!(refundable, MarketError::NotRefundable);
        let amount = ctx.accounts.position.amount;
        settle(&mut ctx.accounts.market, &mut ctx.accounts.position, &ctx.accounts.user.to_account_info(), amount)
    }
}

fn winning_pool(market: &Market) -> u64 {
    if market.outcome == SIDE_ALIVE { market.pool_alive } else { market.pool_dead }
}

/// Full-refund conditions: unknown outcome, or resolved with an empty winning pool.
fn refund_condition(market: &Market) -> bool {
    market.resolved && (market.outcome == OUTCOME_UNKNOWN || winning_pool(market) == 0)
}

fn claimable(market: &Market, position: &Position) -> Result<u64> {
    if refund_condition(market) {
        return Ok(position.amount);
    }
    require!(position.side == market.outcome, MarketError::LosingPosition);
    payout(position.amount, market.pool_alive, market.pool_dead, market.outcome)
}

/// Parimutuel payout with checked u128 arithmetic, floor division, no fee.
pub fn payout(stake: u64, pool_alive: u64, pool_dead: u64, outcome: u8) -> Result<u64> {
    let total = (pool_alive as u128).checked_add(pool_dead as u128).ok_or(MarketError::Overflow)?;
    let win = if outcome == SIDE_ALIVE { pool_alive } else { pool_dead } as u128;
    require!(win > 0, MarketError::EmptyWinningPool);
    let amount = (stake as u128)
        .checked_mul(total)
        .ok_or(MarketError::Overflow)?
        .checked_div(win)
        .ok_or(MarketError::Overflow)?;
    u64::try_from(amount).map_err(|_| MarketError::Overflow.into())
}

fn settle(market: &mut Account<Market>, position: &mut Account<Position>, user: &AccountInfo, amount: u64) -> Result<()> {
    require!(!position.claimed, MarketError::AlreadyClaimed);
    position.claimed = true;
    let market_info = market.to_account_info();
    let rent_min = Rent::get()?.minimum_balance(market_info.data_len());
    let available = market_info.lamports().checked_sub(rent_min).ok_or(MarketError::Overflow)?;
    require!(amount <= available, MarketError::InsufficientPool);
    **market_info.try_borrow_mut_lamports()? = market_info
        .lamports()
        .checked_sub(amount)
        .ok_or(MarketError::Overflow)?;
    **user.try_borrow_mut_lamports()? = user
        .lamports()
        .checked_add(amount)
        .ok_or(MarketError::Overflow)?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(day: u32, is_demo: bool)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: gatekeeper pubkey recorded at creation; must co-sign every place_bet.
    pub gatekeeper: UncheckedAccount<'info>,
    /// CHECK: mainnet token mint this market is about; not a devnet mint account.
    pub token_mint: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Market::INIT_SPACE,
        seeds = [b"market", token_mint.key().as_ref(), &day.to_le_bytes(), &[is_demo as u8]],
        bump
    )]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    // Gatekeeper co-signature is mandatory: the server-side dev-wallet filter
    // cannot be bypassed by calling this program directly.
    #[account(constraint = gatekeeper.key() == market.gatekeeper @ MarketError::BadGatekeeper)]
    pub gatekeeper: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(constraint = authority.key() == market.authority @ MarketError::NotAuthority)]
    pub authority: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
        constraint = position.user == user.key() @ MarketError::NotPositionOwner,
        constraint = position.market == market.key() @ MarketError::WrongMarket
    )]
    pub position: Account<'info, Position>,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub authority: Pubkey,
    pub gatekeeper: Pubkey,
    pub token_mint: Pubkey,
    pub day: u32,
    pub is_demo: bool,
    pub open_ts: i64,
    pub close_ts: i64,
    pub pool_alive: u64,
    pub pool_dead: u64,
    pub outcome: u8,
    pub resolved: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub user: Pubkey,
    pub side: u8,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[error_code]
pub enum MarketError {
    #[msg("Invalid market window")]
    InvalidWindow,
    #[msg("Invalid day")]
    InvalidDay,
    #[msg("Market is not open for betting")]
    MarketClosed,
    #[msg("Invalid side")]
    InvalidSide,
    #[msg("Stake must be > 0 and <= 0.1 SOL")]
    InvalidStake,
    #[msg("Market already resolved")]
    AlreadyResolved,
    #[msg("Market not resolved yet")]
    NotResolved,
    #[msg("Invalid outcome")]
    InvalidOutcome,
    #[msg("Too early to resolve")]
    TooEarlyToResolve,
    #[msg("Only the authority can resolve")]
    NotAuthority,
    #[msg("Gatekeeper signature does not match this market")]
    BadGatekeeper,
    #[msg("Position belongs to another wallet")]
    NotPositionOwner,
    #[msg("Position belongs to another market")]
    WrongMarket,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Losing position has nothing to claim")]
    LosingPosition,
    #[msg("Winning pool is empty")]
    EmptyWinningPool,
    #[msg("Not refundable yet")]
    NotRefundable,
    #[msg("Pool balance insufficient")]
    InsufficientPool,
    #[msg("Arithmetic overflow")]
    Overflow,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payout_parimutuel() {
        // 0.1 alive vs 0.3 dead: alive winner gets 0.1 * 0.4 / 0.1 = 0.4 SOL.
        assert_eq!(payout(100_000_000, 100_000_000, 300_000_000, SIDE_ALIVE).unwrap(), 400_000_000);
        // Two equal winners split proportionally.
        assert_eq!(payout(50_000_000, 100_000_000, 100_000_000, SIDE_DEAD).unwrap(), 100_000_000);
    }
}
