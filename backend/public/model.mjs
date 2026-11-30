export const menu = [
  {
    id: "burger",
    name: "House burger",
    description: "Beef patty, aged cheddar, house relish",
    price: 14500,
    image: "burger.jpg",
    alt: "Cheeseburger on a plate with fries",
  },
  {
    id: "salad",
    name: "Seasonal harvest bowl",
    description: "Roasted vegetables, greens, lemon dressing",
    price: 12500,
    image: "salad.jpg",
    alt: "Colourful grain and vegetable bowl",
  },
  {
    id: "water",
    name: "Sparkling water",
    description: "Chilled · 500 ml",
    price: 3000,
    image: "water.jpg",
    alt: "Water being poured from a glass bottle",
  },
];
export const money = (cents) => "R" + (cents / 100).toFixed(2);
export function totalOrder(items) {
  return items.reduce((sum, item) => {
    const product = menu.find((p) => p.id === item.id);
    if (
      !product ||
      !Number.isInteger(item.qty) ||
      item.qty < 1 ||
      item.qty > 20
    )
      throw new Error("Invalid sample item");
    return sum + product.price * item.qty;
  }, 0);
}
export function splitBill(total, parts, tipPercent) {
  if (
    !Number.isInteger(total) ||
    total < 0 ||
    ![1, 2, 4].includes(parts) ||
    ![0, 10, 15].includes(tipPercent)
  )
    throw new Error("Invalid split");
  const share = Math.round(total / parts);
  const tip = Math.round((share * tipPercent) / 100);
  return { share, tip, total: share + tip, remaining: total - share };
}
export function calculateScenario(guests, adoption, minutes) {
  if (
    ![guests, adoption, minutes].every(Number.isFinite) ||
    guests < 0 ||
    adoption < 0 ||
    adoption > 100 ||
    minutes < 0
  )
    throw new Error("Invalid assumptions");
  const participating = (guests * adoption) / 100;
  return {
    participating,
    minutes: participating * minutes,
    hours: (participating * minutes * 26) / 60,
  };
}
export function validOrder(value) {
  try {
    return (
      !!value &&
      Array.isArray(value.items) &&
      value.items.length > 0 &&
      value.items.length <= menu.length &&
      new Set(value.items.map((i) => i.id)).size === value.items.length &&
      totalOrder(value.items) > 0 &&
      [0, 1, 2].includes(value.stage) &&
      typeof value.paid === "boolean" &&
      (!value.payment ||
        ([1, 2, 4].includes(value.payment.parts) &&
          [0, 10, 15].includes(value.payment.tipPercent)))
    );
  } catch {
    return false;
  }
}
