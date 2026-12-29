export class OrderService {
  private saved = 0;

  calculateTotal(price: number): number {
    const tax = price * 0.1;
    return price + tax;
  }

  submit(): void {
    this.saved++;
  }
}

export function createService(): OrderService {
  return new OrderService();
}
