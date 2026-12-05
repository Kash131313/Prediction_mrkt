// Keep existing notification/back links while rejecting unknown destinations.
export function marketDestination(params = {}) {
  params = params && typeof params === "object" ? params : {};
  return {
    tab: ["events", "my", "secondary"].includes(params.tab) ? params.tab : "events",
    myBetsSubtab: ["menu", "bets", "events", "incoming", "history"].includes(params.myBetsSubtab) ? params.myBetsSubtab : "menu",
    secondarySubtab: ["menu", "listings", "positions", "history"].includes(params.secondarySubtab) ? params.secondarySubtab : "menu",
  };
}

export function marketNavigationText(locale) {
  return locale === "ru" ? {
    menu: "Меню", market: "Маркет", assistant: "Помощник #4ALL",
    events: "События", my: "Профиль", secondary: "Купить и продать", create: "Создать событие",
    bets: "Мои позиции", created: "Мои события", incoming: "Приглашения", history: "История",
    offers: "Купить", sell: "Продать", trades: "История",
    betsHint: "Ваши ставки и купленные позиции. Откройте событие, чтобы посмотреть результат и доступные выплаты.",
    eventsHint: "События, которые создали вы. Здесь можно объявить результат и следить за расчётом.",
    incomingHint: "Приглашения на частное пари. Посмотрите условия перед принятием или отказом.",
    historyHint: "",
    listingsHint: "Купите позицию у другого участника. Это покупка существующей ставки; её результат ещё может измениться.",
    positionsHint: "Выберите свою позицию, чтобы выставить её на продажу или изменить предложение.",
    tradesHint: "Покупки и продажи позиций на вторичном рынке.",
  } : {
    menu: "Menu", market: "Market", assistant: "#4ALL assistant",
    events: "Events", my: "Profile", secondary: "Buy & sell", create: "Create event",
    bets: "My positions", created: "My events", incoming: "Invitations", history: "History",
    offers: "Buy", sell: "Sell", trades: "History",
    betsHint: "Your bets and purchased positions. Open an event to see its result and available payouts.",
    eventsHint: "Events you created. Announce results and follow settlement here.",
    incomingHint: "Invitations to private bets. Review the terms before accepting or declining.",
    historyHint: "",
    listingsHint: "Buy a position from another participant. You are buying an existing bet; its outcome can still change.",
    positionsHint: "Choose a position you own to offer it for sale or update your offer.",
    tradesHint: "Your purchases and sales of positions on the secondary market.",
  };
}
