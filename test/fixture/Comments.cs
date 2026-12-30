// Copyright, not about the namespace.

using System;

namespace Shop.Orders;

/// <summary>Adds up orders.</summary>
/// <remarks>
/// Used by <see cref="T:Shop.Invoice"/>.
/// <para>Not for refunds.</para>
/// </remarks>
[Serializable]
public class Totals // one per customer
{
    // Helpers below.

    /// <summary>The highest total, such as <c>1 &lt; 2</c>.</summary>
    [Obsolete("Use { ; } // not a comment")]
    private int highest = 5; // in cents

    /// <summary>
    /// Adds the discount
    /// and the tax.
    /// </summary>
    /// <returns>The total in cents.</returns>
    /// <param name="order">The order to total.</param>
    /// <exception cref="ArgumentNullException"/>
    // Slow for large orders.
    // Keep it simple.
    public int Total(Order order)
    {
        // The discount comes first,
        // as on the invoice.
        var net = order.Subtotal - order.Discount;
        var url = "http://example.com"; /* a
                                         * block */
        // ------
        return AddTax(net); // rounds up
    }

    /// <inheritdoc/>
    public override string ToString() => "";

    public int AddTax(int net) => net;
}

public enum Status
{
    /// <summary>Just made.</summary>
    New, // the default
    /// <summary>On its way.
    Sent,
    Gone
}
