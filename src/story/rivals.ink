// Диалоги соперников режима «Ключ на капот».
// Компиляция: npm run ink  (выполняется автоматически перед npm run dev / build)
//
// ВХОД — перед каждым запуском DialogRunner копирует значения из CareerState.
// Менять их в Ink бесполезно: деньги и машины меняет только CareerManager.
VAR money = 0
VAR max_side_bet = 0
VAR player_car = ""
VAR rival_car = ""
VAR respect = 0
VAR wins_vs = 0
VAR losses_vs = 0
VAR target_time = 0
VAR duel_result = "none"
VAR money_delta = 0
VAR prize_sold_for = 0
VAR bankrupt = false

// ВЫХОД — после диалога их читает CareerManager.
VAR duel_accepted = false
VAR side_bet = 0
VAR respect_delta = 0

// Время соперника считает CareerManager (формула в одном месте — в TS).
// Запасная реализация ниже нужна только для запуска истории без игры (inky, тесты).
EXTERNAL duel_target_time(respect_delta)

-> DONE

=== function duel_target_time(delta) ===
~ return target_time

// ============================================================ Дана «Сварка» Корвин
=== dana ===
{
- losses_vs > 0:
    Опять ты. Как там пешком, нормально? #speaker:dana
- wins_vs > 0:
    Ты уехал на моей машине. Думал, я забуду? Я теперь на {rival_car} — и я стала быстрее. #speaker:dana
- else:
    Новенький. {player_car}, значит. Блестит, пока не поцарапали. #speaker:dana
}
{respect < -30:
    И не надейся на поблажки. Ты мне ещё за прошлый раз должен. #speaker:dana
}
Правила простые: два круга полигона. Кто первый — забирает ключи от машины второго. Навсегда. #speaker:dana
Я ставлю {rival_car}. #speaker:dana

* [«Слышал о тебе. Пусть победит лучший.»]
    ~ respect_delta += 10
    Вежливый. Редкость. Посмотрим, как ты водишь. #speaker:dana
* [«Твоя консервная банка уже моя.»]
    ~ respect_delta -= 25
    Ах так. Тогда я поеду как на собственных похоронах. Твоих. #speaker:dana
    (Дана злится и поедет быстрее.) #speaker:narrator
* [Молча кивнуть.]
    Молчун. Ладно, говорить будут шины. #speaker:dana

- (side_bet_offer)
{max_side_bet >= 1000:
    Сверху деньгами поднимешь? #speaker:dana
    -> bet_choice
}
-> final_word

= bet_choice
* {max_side_bet >= 5000} [«Ещё $5000 сверху.»]
    ~ side_bet = 5000
    Пять штук. Звучит как музыка. #speaker:dana
* {max_side_bet >= 1000} [«Ещё ${max_side_bet} — всё, что есть.»]
    ~ side_bet = max_side_bet
    ~ respect_delta += 5
    Всё на кон? Безумие. Мне нравится. #speaker:dana
* [«Только ключи.»]
    Как скажешь. #speaker:dana
- -> final_word

= final_word
Последний шанс передумать. #speaker:dana
* [Бросить ключ на капот.]
    ~ duel_accepted = true
    Время пошло. Мне нужно {duel_target_time(respect_delta)} секунд — уложишься быстрее, и {rival_car} твоя. #speaker:dana
    -> DONE
* [«Я пас.»]
    ~ duel_accepted = false
    ~ respect_delta -= 5
    Так и думала. Возвращайся, когда отрастишь смелость. #speaker:dana
    -> DONE

// ------------------------------------------------------------ после заезда
=== dana_after ===
{duel_result == "win":
    ~ respect_delta += 15
    {prize_sold_for > 0:
        Держи ключи... хотя у тебя и гараж забит. Салон даст за неё ${prize_sold_for}. #speaker:dana
    - else:
        Держи ключи. Береги её — я за ней ещё вернусь. #speaker:dana
    }
    {money_delta > 0:
        И деньги. Всё по-честному. #speaker:dana
    }
- else:
    ~ respect_delta += 5
    Ключи. Сюда. #speaker:dana
    {bankrupt:
        Ни машины, ни денег. Для тебя гонки закончились. #speaker:dana
    - else:
        Не расстраивайся. В следующий раз приходи на чём-нибудь побыстрее. #speaker:dana
    }
}
-> DONE
