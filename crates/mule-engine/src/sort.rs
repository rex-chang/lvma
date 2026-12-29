//! 目录条目的排序：文件夹在前，名称按自然顺序、不分大小写。
//!
//! 只按 Unicode 码点和 ASCII 数字比较，不看系统区域设置，所以同一个目录每次的顺序相同。
//! 比较时不分配内存。

use std::cmp::Ordering;
use std::iter::{FlatMap, Peekable};

use crate::model::Entry;

type LoweredChars<'a> =
    FlatMap<std::str::Chars<'a>, std::char::ToLowercase, fn(char) -> std::char::ToLowercase>;

/// 一个名称的小写字符流，可以偷看下一个字符。
struct Lowered<'a>(Peekable<LoweredChars<'a>>);

impl<'a> Lowered<'a> {
    fn new(text: &'a str) -> Self {
        Self(
            text.chars()
                .flat_map(char::to_lowercase as fn(char) -> std::char::ToLowercase)
                .peekable(),
        )
    }

    fn peek(&mut self) -> Option<char> {
        self.0.peek().copied()
    }

    fn take_digit(&mut self) -> Option<char> {
        match self.peek() {
            Some(digit) if digit.is_ascii_digit() => self.0.next(),
            _ => None,
        }
    }
}

pub(crate) fn compare_entries(left: &Entry, right: &Entry) -> Ordering {
    right
        .is_folder
        .cmp(&left.is_folder)
        .then_with(|| compare_names(&left.name, &right.name))
}

/// `book2` 排在 `book10` 前面；只差大小写的两个名称按原字符串排，保证顺序稳定。
pub(crate) fn compare_names(left: &str, right: &str) -> Ordering {
    let mut left_chars = Lowered::new(left);
    let mut right_chars = Lowered::new(right);
    loop {
        let ordering = match (left_chars.peek(), right_chars.peek()) {
            (None, None) => return left.cmp(right),
            (None, Some(_)) => Ordering::Less,
            (Some(_), None) => Ordering::Greater,
            (Some(x), Some(y)) => step(&mut left_chars, &mut right_chars, x, y),
        };
        if ordering != Ordering::Equal {
            return ordering;
        }
    }
}

fn step(left: &mut Lowered<'_>, right: &mut Lowered<'_>, x: char, y: char) -> Ordering {
    if x.is_ascii_digit() && y.is_ascii_digit() {
        compare_digit_runs(left, right)
    } else if x != y {
        x.cmp(&y)
    } else {
        left.0.next();
        right.0.next();
        Ordering::Equal
    }
}

/// 两边都从数字开始：跳过前导零后，位数多的大；位数一样则逐位比。
fn compare_digit_runs(left: &mut Lowered<'_>, right: &mut Lowered<'_>) -> Ordering {
    skip_leading_zeros(left);
    skip_leading_zeros(right);
    let mut first_difference = Ordering::Equal;
    loop {
        match (left.take_digit(), right.take_digit()) {
            (Some(x), Some(y)) => first_difference = first_difference.then(x.cmp(&y)),
            (Some(_), None) => return Ordering::Greater,
            (None, Some(_)) => return Ordering::Less,
            (None, None) => return first_difference,
        }
    }
}

fn skip_leading_zeros(chars: &mut Lowered<'_>) {
    while chars.peek() == Some('0') {
        chars.0.next();
    }
}
