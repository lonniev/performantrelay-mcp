"""Domain errors for PerformantRelay.

``paid_tool`` refunds the debit only when the tool body raises, so every
refusal is an exception. Each one subclasses ValueError because the wheel
shows a ValueError's message to the caller; any other exception becomes a
generic "check operator logs" reply.
"""

from __future__ import annotations


class RelayUsageError(ValueError):
    """The request cannot be honoured as asked (bad amount, key or proof)."""


class RelayRefused(ValueError):
    """The relay answered and refused the management call."""


class RelayUnavailable(ValueError):
    """The relay could not be reached, or kept failing, after every retry."""
