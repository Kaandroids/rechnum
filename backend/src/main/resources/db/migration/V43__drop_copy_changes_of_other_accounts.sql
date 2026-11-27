-- What V42 left of the copies' changes that no longer say anything of the standard's account (ADR 0057). Version 2
-- puts many numbers on another account than version 1 did, and redefines the categories: a copy's change of a
-- standard account's category follows the standard's new one; its changes of a number whose account is now another
-- one described that other account and go; and a row left with nothing in it is no change, as when a person takes
-- every change back.
alter table chart_copy_accounts no force row level security;

update chart_copy_accounts set category = null where not own;

delete from chart_copy_accounts
where not own and number in (
    '0410', '0810', '0930', '0940', '0945', '0946', '0948', '1210', '1580', '1742', '1755', '1900',
    '1990', '2107', '2118', '2218', '2342', '2345', '2736', '2737', '3700', '4110', '4220', '4228',
    '4640', '4650', '4660', '4670', '4700', '4730', '4750', '4800', '4806', '4830', '4855', '4865',
    '4874', '4910', '4920', '4940', '4945', '4950', '4960', '8500', '8819', '8920'
);

delete from chart_copy_accounts
where not own and not unused and name is null and category is null and description is null and fits_for is null
    and not_for is null;

alter table chart_copy_accounts force row level security;
